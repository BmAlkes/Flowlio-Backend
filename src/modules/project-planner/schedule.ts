/**
 * Deterministic scheduling for a project plan. The model proposes the work (tasks, hours, order);
 * dates, load and warnings are computed here so they never depend on what the model claims.
 */
export type PlanTask = {
  ref: string;
  title: string;
  description: string;
  estimatedHours: number;
  assigneeId: string | null;
  dependsOn: string[];
};
export type PlanPhase = { name: string; tasks: PlanTask[] };
export type Member = { id: string; name: string; weeklyHours: number | null; openHours: number };
export type ScheduledTask = PlanTask & { phase: number; startDate: string; endDate: string; workDays: number };
export type Warning =
  | { code: "DEADLINE_AT_RISK"; endDate: string; deadline: string; lateDays: number }
  | { code: "OVERLOADED"; memberId: string; name: string; plannedHours: number; availableHours: number }
  | { code: "UNASSIGNED"; count: number }
  | { code: "NO_HISTORY" }
  | { code: "DEPENDENCY_CYCLE"; refs: string[] };

export const DEFAULT_DAILY_HOURS = 6;

const iso = (date: Date) => date.toISOString().slice(0, 10);
const parse = (day: string) => new Date(`${day}T00:00:00Z`);
const isWorkday = (date: Date) => date.getUTCDay() !== 0 && date.getUTCDay() !== 6;

export function nextWorkday(date: Date, include = true) {
  const next = new Date(date);
  if (!include) next.setUTCDate(next.getUTCDate() + 1);
  while (!isWorkday(next)) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/** The date after `days` workdays, counting `start` as the first. */
export function addWorkdays(start: Date, days: number) {
  let date = nextWorkday(start);
  for (let left = Math.max(1, days) - 1; left > 0; left--) date = nextWorkday(date, false);
  return date;
}

export function workdaysBetween(from: string, to: string) {
  let count = 0;
  for (let date = parse(from); date <= parse(to); date.setUTCDate(date.getUTCDate() + 1)) if (isWorkday(date)) count++;
  return count;
}

/** Hours a person can give a project per workday: their weekly capacity, minus nothing else (open work is reported separately). */
export const dailyHours = (member: Member | undefined) => member?.weeklyHours ? Math.max(1, member.weeklyHours / 5) : DEFAULT_DAILY_HOURS;

/**
 * Orders tasks so dependencies come first (refs that do not exist are dropped),
 * then gives each task the first window after its dependencies in which its assignee is free.
 */
export function schedule(phases: PlanPhase[], members: Member[], startDay: string, deadline?: string | null) {
  const tasks = phases.flatMap((phase, index) => phase.tasks.map(task => ({ ...task, phase: index })));
  const byRef = new Map(tasks.map(task => [task.ref, task]));
  for (const task of tasks) task.dependsOn = [...new Set(task.dependsOn)].filter(ref => byRef.has(ref) && ref !== task.ref);

  const order: typeof tasks = [];
  const state = new Map<string, "visiting" | "done">();
  const cycle: string[] = [];
  const visit = (task: (typeof tasks)[number]) => {
    if (state.get(task.ref) === "done") return;
    if (state.get(task.ref) === "visiting") { cycle.push(task.ref); return; }
    state.set(task.ref, "visiting");
    for (const ref of task.dependsOn) visit(byRef.get(ref)!);
    state.set(task.ref, "done");
    order.push(task);
  };
  tasks.forEach(visit);
  // A cycle cannot be scheduled; the dependency that closes it is removed and reported.
  for (const ref of cycle) for (const task of tasks) task.dependsOn = task.dependsOn.filter(dep => !(dep === ref && order.indexOf(byRef.get(dep)!) > order.indexOf(task)));

  const memberById = new Map(members.map(member => [member.id, member]));
  const freeFrom = new Map<string, Date>();
  const done = new Map<string, Date>();
  const scheduled = new Map<string, ScheduledTask>();
  const start = nextWorkday(parse(startDay));
  for (const task of order) {
    let earliest = start;
    for (const ref of task.dependsOn) {
      const end = done.get(ref);
      if (end) { const after = nextWorkday(end, false); if (after > earliest) earliest = after; }
    }
    const owner = task.assigneeId ?? "";
    if (task.assigneeId) { const free = freeFrom.get(owner); if (free && free > earliest) earliest = free; }
    const workDays = Math.max(1, Math.ceil(task.estimatedHours / dailyHours(memberById.get(owner))));
    const end = addWorkdays(earliest, workDays);
    done.set(task.ref, end);
    if (task.assigneeId) freeFrom.set(owner, nextWorkday(end, false));
    scheduled.set(task.ref, { ...task, startDate: iso(earliest), endDate: iso(end), workDays });
  }

  const result = tasks.map(task => scheduled.get(task.ref)!);
  const endDate = result.reduce((latest, task) => (task.endDate > latest ? task.endDate : latest), iso(start));
  const warnings: Warning[] = [];
  if (cycle.length) warnings.push({ code: "DEPENDENCY_CYCLE", refs: [...new Set(cycle)] });
  if (deadline && endDate > deadline) warnings.push({ code: "DEADLINE_AT_RISK", endDate, deadline, lateDays: workdaysBetween(deadline, endDate) - 1 });
  const unassigned = result.filter(task => !task.assigneeId).length;
  if (unassigned) warnings.push({ code: "UNASSIGNED", count: unassigned });

  // Load: planned hours plus work already open for the person, against their capacity over the project window.
  const windowDays = workdaysBetween(iso(start), deadline && deadline > endDate ? deadline : endDate);
  for (const member of members) {
    const planned = result.filter(task => task.assigneeId === member.id).reduce((sum, task) => sum + task.estimatedHours, 0);
    if (!planned) continue;
    const available = Math.round(dailyHours(member) * windowDays);
    const total = Math.round((planned + member.openHours) * 10) / 10;
    if (total > available) warnings.push({ code: "OVERLOADED", memberId: member.id, name: member.name, plannedHours: total, availableHours: available });
  }
  return { tasks: result, startDate: iso(start), endDate, warnings };
}
