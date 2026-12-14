// Free time in a person's calendar, worked out from their events instead of guessed by the model.
// Calendar events use whole local hours (start_hour inclusive, end_hour exclusive), so hours are the unit.

export type BusyEvent={date:string;start_hour:number;end_hour:number};
export type FreeWindow={date:string;weekday:string;start_hour:number;end_hour:number;hours:number};
export type FreeSlotOptions={
 from:string;to:string;           // YYYY-MM-DD, local days, inclusive
 durationHours:number;            // shortest window worth returning
 dayStartHour:number;dayEndHour:number; // working hours, end exclusive (18 = until 18:00)
 includeWeekends:boolean;
 today:string;currentHour:number; // the person's local day and hour: nothing in the past is offered
 limit:number;
};

const WEEKDAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const MAX_DAYS=31;

function* days(from:string,to:string){
 const day=new Date(`${from}T00:00:00Z`);const last=new Date(`${to}T00:00:00Z`);
 for(let n=0;day<=last&&n<MAX_DAYS;n++,day.setUTCDate(day.getUTCDate()+1))yield{date:day.toISOString().slice(0,10),weekday:day.getUTCDay()};
}

export function findFreeWindows(events:BusyEvent[],o:FreeSlotOptions):{windows:FreeWindow[];truncated:boolean}{
 const busy=new Map<string,boolean[]>();
 for(const e of events){
  // An end at or before the start runs to midnight (23:00–0:00, or a whole day stored as 0–0).
  const end=e.end_hour>e.start_hour?e.end_hour:24;
  const hours=busy.get(e.date)??Array(24).fill(false);
  for(let h=Math.max(0,e.start_hour);h<Math.min(24,end);h++)hours[h]=true;
  busy.set(e.date,hours);
 }
 const windows:FreeWindow[]=[];let truncated=false;
 for(const{date,weekday}of days(o.from,o.to)){
  if(date<o.today)continue;
  if(!o.includeWeekends&&(weekday===0||weekday===6))continue;
  const hours=busy.get(date)??Array(24).fill(false);
  // Today starts at the next whole hour.
  const first=date===o.today?Math.max(o.dayStartHour,o.currentHour+1):o.dayStartHour;
  let start:number|null=null;
  for(let h=first;h<=o.dayEndHour;h++){
   const free=h<o.dayEndHour&&!hours[h];
   if(free&&start===null)start=h;
   if(!free&&start!==null){
    if(h-start>=o.durationHours){
     if(windows.length>=o.limit){truncated=true;return{windows,truncated};}
     windows.push({date,weekday:WEEKDAYS[weekday],start_hour:start,end_hour:h,hours:h-start});
    }
    start=null;
   }
  }
 }
 return{windows,truncated};
}
