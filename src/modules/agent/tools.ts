import { z } from 'zod';
import type { Pool } from 'pg';
import { canManageClients,canViewProjectFinancials,type Actor } from '../../security/resource-policy';
import { clientCols,clientHref,makeSources,projectCols,projectHref,projectVisible,requireMember,taskCols,taskVisible } from './context';
import { AgentError,type Context,type Source } from './policy';
import { calendarDate } from '../capacity/calculation';
import { findFreeWindows } from './free-slots';

// Read-only query tools. Each one applies the same organization, role and visibility predicates as
// the preloaded context, so the model can never see more than the signed-in user can.
const MAX_ROWS=25,MAX_TOOL_SOURCES=250;
const id=z.string().min(1).max(128);
const text=z.string().trim().min(1).max(100);
const limit=z.number().int().min(1).max(MAX_ROWS).default(15);
const day=calendarDate;
// Calendar days are stored as the owner's local midnight in UTC; read them back in the owner's zone.
const userZone="coalesce((select z.name from users u join pg_timezone_names z on z.name=u.timezone where u.id=$2),'UTC')";
const schemas={
 list_projects:z.object({status:z.enum(['pending','ongoing','delayed','completed']).optional(),overdue:z.boolean().optional(),query:text.optional(),limit}).strict(),
 list_tasks:z.object({status:z.enum(['todo','in_progress','completed']).optional(),overdue:z.boolean().optional(),due_within_days:z.number().int().min(0).max(90).optional(),assigned_to_me:z.boolean().optional(),unassigned:z.boolean().optional(),project_id:id.optional(),query:text.optional(),limit}).strict(),
 list_clients:z.object({type:z.enum(['lead','client']).optional(),status:text.optional(),follow_up_due:z.boolean().optional(),query:text.optional(),limit}).strict(),
 list_invoices:z.object({status:z.enum(['draft','sent','paid','overdue','cancelled']).optional(),client_id:id.optional(),limit}).strict(),
 list_calendar_events:z.object({from:day.optional(),to:day.optional(),query:text.optional(),limit}).strict(),
 find_free_slots:z.object({from:day.optional(),to:day.optional(),duration_hours:z.number().int().min(1).max(8).default(1),day_start_hour:z.number().int().min(0).max(23).default(9),day_end_hour:z.number().int().min(1).max(24).default(18),include_weekends:z.boolean().default(false),limit}).strict().refine(v=>v.day_end_hour>v.day_start_hour,{message:'day_end_hour must be after day_start_hour'}),
 list_time_entries:z.object({from:day.optional(),to:day.optional(),project_id:id.optional(),limit}).strict(),
 list_milestones:z.object({project_id:id.optional(),overdue:z.boolean().optional(),due_within_days:z.number().int().min(0).max(90).optional(),limit}).strict(),
 list_proposals:z.object({status:z.enum(['pending','approved','rejected']).optional(),client_id:id.optional(),limit}).strict(),
 get_overview_counts:z.object({}).strict(),
};
type ToolName=keyof typeof schemas;
const fn=(name:ToolName,description:string,properties:Record<string,unknown>={})=>({type:'function' as const,function:{name,description,parameters:{type:'object',properties,additionalProperties:false}}});
const limitProp={limit:{type:'integer',minimum:1,maximum:MAX_ROWS,description:`Rows to return (default 15, max ${MAX_ROWS}).`}};
const definitions:Record<ToolName,ReturnType<typeof fn>>={
 get_overview_counts:fn('get_overview_counts','Exact totals visible to the user: projects by status, tasks by status with overdue and unassigned counts, and for managers clients/leads by status and due follow-ups. Use this for any "how many" question instead of counting list results.'),
 list_projects:fn('list_projects','List projects the user can see, soonest end date first. Reports total_matching.',{status:{type:'string',enum:['pending','ongoing','delayed','completed']},overdue:{type:'boolean',description:'Only unfinished projects whose end date has passed.'},query:{type:'string',description:'Name contains.'},...limitProp}),
 list_tasks:fn('list_tasks','List tasks the user can see, soonest end date first. Reports total_matching.',{status:{type:'string',enum:['todo','in_progress','completed']},overdue:{type:'boolean',description:'Only unfinished tasks whose end date has passed.'},due_within_days:{type:'integer',minimum:0,maximum:90,description:'Unfinished tasks ending from today within N days.'},assigned_to_me:{type:'boolean'},unassigned:{type:'boolean'},project_id:{type:'string'},query:{type:'string',description:'Title contains.'},...limitProp}),
 list_clients:fn('list_clients','List clients and leads (managers only). Reports total_matching.',{type:{type:'string',enum:['lead','client']},status:{type:'string'},follow_up_due:{type:'boolean',description:'Only records whose follow-up date has arrived.'},query:{type:'string',description:'Name contains.'},...limitProp}),
 list_invoices:fn('list_invoices','List invoices (owners and admins only). overdue means sent past the due date. Reports total_matching.',{status:{type:'string',enum:['draft','sent','paid','overdue','cancelled']},client_id:{type:'string'},...limitProp}),
 list_calendar_events:fn('list_calendar_events',"The user's own calendar events (meetings, appointments, personal), earliest first, with local day and whole start/end hours. Defaults to today through the next 14 days. Use it for agenda, schedule, availability or \"what do I have\" questions. Reports total_matching.",{from:{type:'string',description:'First day, YYYY-MM-DD.'},to:{type:'string',description:'Last day, YYYY-MM-DD.'},query:{type:'string',description:'Title contains.'},...limitProp}),
 find_free_slots:fn('find_free_slots',"Free windows in the user's own calendar (Flowlio events, including those synced from Google Calendar), worked out from the events, in whole local hours. Use it whenever the user asks when they are free, for a good time for a meeting, or to suggest a slot. Only offers future hours inside working hours, weekdays unless include_weekends. Defaults: from today, 7 days, 09:00-18:00, at least 1 hour. It does not know other people's calendars, and an event imported from Google that spans several days counts only on its first day.",{from:{type:'string',description:'First day, YYYY-MM-DD.'},to:{type:'string',description:'Last day, YYYY-MM-DD (at most 31 days).'},duration_hours:{type:'integer',minimum:1,maximum:8,description:'Shortest window needed, in hours.'},day_start_hour:{type:'integer',minimum:0,maximum:23,description:'Working day start hour (default 9).'},day_end_hour:{type:'integer',minimum:1,maximum:24,description:'Working day end hour, exclusive (default 18).'},include_weekends:{type:'boolean'},...limitProp}),
 list_time_entries:fn('list_time_entries',"Time the user tracked, newest first, with minutes and the project/task. Defaults to the last 7 days. Reports total_matching and total_minutes.",{from:{type:'string',description:'First day, YYYY-MM-DD.'},to:{type:'string',description:'Last day, YYYY-MM-DD.'},project_id:{type:'string'},...limitProp}),
 list_milestones:fn('list_milestones','Project milestones the user can see, soonest due first. Reports total_matching.',{project_id:{type:'string'},overdue:{type:'boolean',description:'Only unfinished milestones whose due date has passed.'},due_within_days:{type:'integer',minimum:0,maximum:90,description:'Unfinished milestones due from today within N days.'},...limitProp}),
 list_proposals:fn('list_proposals','List sales proposals (managers only), newest first. Reports total_matching.',{status:{type:'string',enum:['pending','approved','rejected']},client_id:{type:'string'},...limitProp}),
};
export type Toolbox={definitions:unknown[];execute:(name:string,args:unknown)=>Promise<unknown>};
const like=(v:string)=>v.replace(/[\\%_]/g,'\\$&');
const hidden=new Set(['created_by','visibility','updated_at','parent_id','start_after','finish_before','total','total_minutes']);
// Compact projection for the model: drop internals and shorten long text.
const view=(s:Source)=>({key:s.key,title:s.title,...Object.fromEntries(Object.entries(s.data).filter(([k])=>!hidden.has(k)).map(([k,v])=>{const max=s.kind==='calendar'&&k==='description'?2000:300;return[k,typeof v==='string'&&v.length>max?v.slice(0,max)+'…':v];}))});

export function toolNamesFor(a:Actor):ToolName[]{
 return['get_overview_counts','list_projects','list_tasks','list_calendar_events','find_free_slots','list_time_entries','list_milestones',...(canManageClients(a)?['list_clients' as const,'list_proposals' as const]:[]),...(canViewProjectFinancials(a)?['list_invoices' as const]:[])];
}

export function createToolbox(pool:Pool,a:Actor,context:Context):Toolbox{
 const allowed=new Set<string>(toolNamesFor(a));const org=a.organizationId!;
 async function query(name:ToolName,args:any):Promise<{rows:any[];kind:string;href:(r:any)=>string}|{summary:unknown}>{
  if(name==='list_projects'){
   const rows=(await pool.query(`select ${projectCols},(count(*) over())::int total from projects p where ${projectVisible} and ($3::text is null or p.status=$3) and ($4::boolean is not true or (p.end_date<current_date and p.status<>'completed')) and ($5::text is null or p.name ilike '%'||$5||'%') order by p.end_date asc nulls last,p.updated_at desc,p.id limit $6`,[org,a.id,args.status??null,args.overdue??null,args.query?like(args.query):null,args.limit])).rows;
   return{rows,kind:'project',href:projectHref};
  }
  if(name==='list_tasks'){
   const rows=(await pool.query(`select ${taskCols},p.name project_name,(count(*) over())::int total from tasks t join projects p on p.id=t.project_id where ${projectVisible} and ${taskVisible} and ($3::text is null or t.status=$3) and ($4::boolean is not true or (t.end_date<current_date and t.status<>'completed')) and ($5::int is null or (t.status<>'completed' and t.end_date>=current_date and t.end_date<=current_date+$5::int)) and ($6::boolean is not true or t.assigned_to=$2) and ($7::boolean is not true or t.assigned_to is null) and ($8::text is null or t.project_id=$8) and ($9::text is null or t.title ilike '%'||$9||'%') order by t.end_date asc nulls last,t.updated_at desc,t.id limit $10`,[org,a.id,args.status??null,args.overdue??null,args.due_within_days??null,args.assigned_to_me??null,args.unassigned??null,args.project_id??null,args.query?like(args.query):null,args.limit])).rows;
   return{rows,kind:'task',href:projectHref};
  }
  if(name==='list_clients'){
   const rows=(await pool.query(`select ${clientCols},(count(*) over())::int total from clients where organization_id=$1 and ($2::text is null or type=$2) and ($3::text is null or status=$3) and ($4::boolean is not true or (follow_up_at is not null and follow_up_at<=now())) and ($5::text is null or name ilike '%'||$5||'%') order by follow_up_at asc nulls last,updated_at desc,id limit $6`,[org,args.type??null,args.status??null,args.follow_up_due??null,args.query?like(args.query):null,args.limit])).rows;
   return{rows,kind:'client',href:clientHref};
  }
  if(name==='list_invoices'){
   const status=args.status==='overdue'?"($3::text is null and (status='overdue' or (status='sent' and due_date<now())))":args.status?'status=$3':'$3::text is null';
   const rows=(await pool.query(`select id,invoice_number as title,client_id,amount,currency_code,status,due_date,(count(*) over())::int total from invoices where organization_id=$1 and ($2::text is null or client_id=$2) and ${status} order by due_date asc nulls last,created_at desc,id limit $4`,[org,args.client_id??null,args.status&&args.status!=='overdue'?args.status:null,args.limit])).rows;
   return{rows,kind:'invoice',href:()=>'/dashboard/invoice'};
  }
  if(name==='list_calendar_events'){
   const rows=(await pool.query(`with z as (select ${userZone} tz),l as (select e.*,((e.date at time zone 'UTC') at time zone z.tz)::date local_day,(now() at time zone z.tz)::date today from calendar_events e cross join z where e.organization_id=$1 and e.user_id=$2)
    select id,title,description,to_char(local_day,'YYYY-MM-DD') date,start_hour,end_hour,calendar_type,platform,updated_at,(count(*) over())::int total from l where local_day between coalesce($3::date,today) and coalesce($4::date,coalesce($3::date,today)+14) and ($5::text is null or title ilike '%'||$5||'%') order by local_day,start_hour,id limit $6`,[org,a.id,args.from??null,args.to??null,args.query?like(args.query):null,args.limit])).rows;
   return{rows,kind:'calendar',href:()=>'/dashboard/calender'};
  }
  if(name==='list_time_entries'){
   const rows=(await pool.query(`with z as (select ${userZone} tz) select e.id,coalesce(nullif(e.description,''),t.title,p.name) title,e.project_id,p.name project_name,e.task_id,t.title task_title,to_char((e.start_time at time zone 'UTC') at time zone z.tz,'YYYY-MM-DD') date,e.duration minutes,e.status,e.billable,(count(*) over())::int total,(sum(e.duration) over())::int total_minutes
    from time_entries e join projects p on p.id=e.project_id left join tasks t on t.id=e.task_id and t.project_id=p.id cross join z where ${projectVisible} and e.user_id=$2 and (e.task_id is null or ${taskVisible}) and ($3::text is null or p.id=$3)
    and ((e.start_time at time zone 'UTC') at time zone z.tz)::date between coalesce($4::date,(now() at time zone z.tz)::date-6) and coalesce($5::date,(now() at time zone z.tz)::date) order by e.start_time desc,e.id limit $6`,[org,a.id,args.project_id??null,args.from??null,args.to??null,args.limit])).rows;
   return{rows,kind:'time',href:()=>'/dashboard/time-tracking'};
  }
  if(name==='list_milestones'){
   const rows=(await pool.query(`select m.id,m.title,m.project_id,p.name project_name,m.status,to_char(m.due_date,'YYYY-MM-DD') due_date,(count(*) over())::int total from project_milestones m join projects p on p.id=m.project_id where ${projectVisible} and m.organization_id=$1 and ($3::text is null or m.project_id=$3) and ($4::boolean is not true or (m.due_date<current_date and m.status<>'completed')) and ($5::int is null or (m.status<>'completed' and m.due_date>=current_date and m.due_date<current_date+($5::int+1))) order by m.due_date asc nulls last,m.id limit $6`,[org,a.id,args.project_id??null,args.overdue??null,args.due_within_days??null,args.limit])).rows;
   return{rows,kind:'milestone',href:r=>projectHref(r)+'#delivery-reviews'};
  }
  if(name==='list_proposals'){
   const rows=(await pool.query('select id,project_title as title,client_id,client_name,company_name,status,updated_at,(count(*) over())::int total from proposals where organization_id=$1 and ($2::text is null or status=$2) and ($3::text is null or client_id=$3) order by updated_at desc,id limit $4',[org,args.status??null,args.client_id??null,args.limit])).rows;
   return{rows,kind:'proposal',href:()=>'/dashboard/proposals'};
  }
  const own=[org,a.id];
  const projects=(await pool.query(`select p.status,count(*)::int n from projects p where ${projectVisible} group by 1 order by 1`,own)).rows;
  const tasks=(await pool.query(`select t.status,count(*)::int n,(count(*) filter (where t.end_date<current_date and t.status<>'completed'))::int overdue,(count(*) filter (where t.assigned_to is null))::int unassigned from tasks t join projects p on p.id=t.project_id where ${projectVisible} and ${taskVisible} group by 1 order by 1`,own)).rows;
  const summary:Record<string,unknown>={projects_by_status:Object.fromEntries(projects.map(r=>[r.status,r.n])),tasks_by_status:Object.fromEntries(tasks.map(r=>[r.status,{count:r.n,overdue:r.overdue,unassigned:r.unassigned}]))};
  if(canManageClients(a)){
   const clients=(await pool.query("select type,status,count(*)::int n,(count(*) filter (where follow_up_at is not null and follow_up_at<=now()))::int follow_up_due from clients where organization_id=$1 group by 1,2 order by 1,2",[org])).rows;
   summary.clients_by_type_and_status=clients.map(r=>({type:r.type,status:r.status,count:r.n,follow_up_due:r.follow_up_due}));
  }
  return{summary};
 }
 // Free windows come from the person's own events in their time zone; they are computed, not records, so nothing is added to the sources.
 async function freeSlots(args:{from?:string;to?:string;duration_hours:number;day_start_hour:number;day_end_hour:number;include_weekends:boolean;limit:number}){
  const now=(await pool.query("with z as (select coalesce((select z.name from users u join pg_timezone_names z on z.name=u.timezone where u.id=$1),'UTC') tz) select tz,to_char((now() at time zone tz)::date,'YYYY-MM-DD') today,extract(hour from now() at time zone tz)::int as current_hour from z",[a.id])).rows[0];
  const from=args.from??now.today;
  const plus=(d:string,n:number)=>{const v=new Date(d+'T00:00:00Z');v.setUTCDate(v.getUTCDate()+n);return v.toISOString().slice(0,10);};
  const to=args.to&&args.to>=from?(args.to>plus(from,30)?plus(from,30):args.to):plus(from,6);
  const events=(await pool.query("select to_char(((e.date at time zone 'UTC') at time zone $3)::date,'YYYY-MM-DD') date,e.start_hour,e.end_hour from calendar_events e where e.organization_id=$1 and e.user_id=$2 and ((e.date at time zone 'UTC') at time zone $3)::date between $4::date and $5::date",[org,a.id,now.tz,from,to])).rows;
  const{windows,truncated}=findFreeWindows(events,{from,to,durationHours:args.duration_hours,dayStartHour:args.day_start_hour,dayEndHour:args.day_end_hour,includeWeekends:args.include_weekends,today:now.today,currentHour:now.current_hour,limit:args.limit});
  return{time_zone:now.tz,from,to,working_hours:`${args.day_start_hour}:00-${args.day_end_hour}:00`,duration_hours:args.duration_hours,busy_events_considered:events.length,free_windows:windows,truncated};
 }
 async function execute(name:string,args:unknown){
  if(!allowed.has(name))return{error:'UNKNOWN_TOOL'};
  const parsed=schemas[name as ToolName].safeParse(args??{});
  if(!parsed.success)return{error:'INVALID_ARGUMENTS',details:parsed.error.issues.slice(0,3).map(i=>`${i.path.join('.')||'arguments'}: ${i.message}`)};
  await requireMember(pool,a);
  if(name==='find_free_slots')return freeSlots(parsed.data as any);
  const out=await query(name as ToolName,parsed.data);
  const fresh:Source[]=[];
  if('summary' in out)fresh.push({key:'summary:overview',kind:'summary',id:'overview',title:'Organization totals',href:'/dashboard',data:out.summary as Record<string,unknown>});
  else fresh.push(...makeSources(out.kind,out.rows,out.href));
  const known=new Set(context.sources.map(s=>s.key));const added=fresh.filter(s=>!known.has(s.key));
  if(context.sources.filter(s=>s.tool).length+added.length>MAX_TOOL_SOURCES)return{error:'SOURCE_LIMIT',message:'Too many records fetched for one answer. Answer with what you already have or narrow the filters.'};
  for(const s of added)context.sources.push({...s,tool:true});
  if('summary' in out)return{key:'summary:overview',...(out.summary as object)};
  const total=out.rows[0]?.total??0;
  return{total_matching:total,returned:out.rows.length,truncated:total>out.rows.length,...(name==='list_time_entries'?{total_minutes:out.rows[0]?.total_minutes??0}:{}),records:fresh.map(view)};
 }
 return{definitions:toolNamesFor(a).map(n=>definitions[n]),execute};
}

// Rechecks, with the user's current access, every record a tool fetched earlier.
// Totals carry no per-record data and are covered by the run's permission scope instead.
export async function stillVisible(pool:Pool,a:Actor,sources:Source[]){
 const ids=(kind:string)=>sources.filter(s=>s.kind===kind).map(s=>s.id);
 const same=(found:{id:string}[],expected:string[])=>{if(new Set(found.map(r=>r.id)).size!==new Set(expected).size)throw new AgentError(403,'ACCESS_CHANGED');};
 const org=a.organizationId!;
 const projects=ids('project'),tasks=ids('task'),clients=ids('client'),invoices=ids('invoice');
 if(projects.length)same((await pool.query(`select p.id from projects p where ${projectVisible} and p.id=any($3::text[])`,[org,a.id,projects])).rows,projects);
 if(tasks.length)same((await pool.query(`select t.id from tasks t join projects p on p.id=t.project_id where ${projectVisible} and ${taskVisible} and t.id=any($3::text[])`,[org,a.id,tasks])).rows,tasks);
 if(clients.length){if(!canManageClients(a))throw new AgentError(403,'ACCESS_CHANGED');same((await pool.query('select id from clients where organization_id=$1 and id=any($2::text[])',[org,clients])).rows,clients);}
 if(invoices.length){if(!canViewProjectFinancials(a))throw new AgentError(403,'ACCESS_CHANGED');same((await pool.query('select id from invoices where organization_id=$1 and id=any($2::text[])',[org,invoices])).rows,invoices);}
 const events=ids('calendar'),entries=ids('time'),milestones=ids('milestone'),proposals=ids('proposal');
 if(events.length)same((await pool.query('select id from calendar_events where organization_id=$1 and user_id=$2 and id=any($3::text[])',[org,a.id,events])).rows,events);
 if(entries.length)same((await pool.query(`select e.id from time_entries e join projects p on p.id=e.project_id left join tasks t on t.id=e.task_id and t.project_id=p.id where ${projectVisible} and e.user_id=$2 and (e.task_id is null or ${taskVisible}) and e.id=any($3::text[])`,[org,a.id,entries])).rows,entries);
 if(milestones.length)same((await pool.query(`select m.id from project_milestones m join projects p on p.id=m.project_id where ${projectVisible} and m.id=any($3::text[])`,[org,a.id,milestones])).rows,milestones);
 if(proposals.length){if(!canManageClients(a))throw new AgentError(403,'ACCESS_CHANGED');same((await pool.query('select id from proposals where organization_id=$1 and id=any($2::text[])',[org,proposals])).rows,proposals);}
}
