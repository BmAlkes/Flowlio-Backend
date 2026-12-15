const {test}=require('node:test');
const assert=require('node:assert/strict');
const {findFreeWindows}=require('../src/modules/agent/free-slots');

// 2099-01-05 is a Monday; 2099-01-03 and 2099-01-04 are a weekend.
const options=(more={})=>({from:'2099-01-05',to:'2099-01-05',durationHours:1,dayStartHour:9,dayEndHour:18,includeWeekends:false,today:'2099-01-01',currentHour:8,limit:15,...more});
const spans=result=>result.windows.map(w=>`${w.date} ${w.start_hour}-${w.end_hour}`);

test('free windows are the working hours between events',()=>{
 const events=[{date:'2099-01-05',start_hour:10,end_hour:12},{date:'2099-01-05',start_hour:14,end_hour:15}];
 const result=findFreeWindows(events,options());
 assert.deepEqual(spans(result),['2099-01-05 9-10','2099-01-05 12-14','2099-01-05 15-18']);
 assert.equal(result.windows[0].weekday,'Monday');assert.equal(result.windows[2].hours,3);assert.equal(result.truncated,false);
});

test('a window must fit the requested duration, and overlapping events merge',()=>{
 const events=[{date:'2099-01-05',start_hour:9,end_hour:11},{date:'2099-01-05',start_hour:10,end_hour:13},{date:'2099-01-05',start_hour:15,end_hour:16}];
 assert.deepEqual(spans(findFreeWindows(events,options({durationHours:2}))),['2099-01-05 13-15','2099-01-05 16-18']);
 assert.deepEqual(spans(findFreeWindows(events,options({durationHours:3}))),[]);
});

test('weekends are skipped unless asked for, and an empty day is one window',()=>{
 assert.deepEqual(spans(findFreeWindows([],options({from:'2099-01-03',to:'2099-01-05'}))),['2099-01-05 9-18']);
 assert.deepEqual(spans(findFreeWindows([],options({from:'2099-01-03',to:'2099-01-04',includeWeekends:true}))),['2099-01-03 9-18','2099-01-04 9-18']);
});

test('nothing in the past is offered: earlier days are skipped and today starts at the next hour',()=>{
 assert.deepEqual(spans(findFreeWindows([],options({from:'2099-01-02',to:'2099-01-05',today:'2099-01-05',currentHour:13}))),['2099-01-05 14-18']);
 assert.deepEqual(spans(findFreeWindows([],options({today:'2099-01-05',currentHour:17}))),[]);
});

test('an event ending at or before its start runs to midnight',()=>{
 assert.deepEqual(spans(findFreeWindows([{date:'2099-01-05',start_hour:16,end_hour:0}],options())),['2099-01-05 9-16']);
 assert.deepEqual(spans(findFreeWindows([{date:'2099-01-05',start_hour:0,end_hour:0}],options())),[]);
});

test('the list stops at the limit and says so',()=>{
 const result=findFreeWindows([],options({from:'2099-01-05',to:'2099-01-09',limit:2}));
 assert.deepEqual(spans(result),['2099-01-05 9-18','2099-01-06 9-18']);assert.equal(result.truncated,true);
});
