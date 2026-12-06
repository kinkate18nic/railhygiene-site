import {reportedComponents} from './domain.mjs';

const day=86400000,months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function timestamp(row){
  const match=String(row.date||'').match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/);
  if(match){const [,d,m,y]=match;let year=Number(y);if(y.length===2)year+=year>=69?1900:2000;
    const [h,min]=String(row.time||'00:00').split(':').map(Number),time=Date.UTC(year,Number(m)-1,Number(d),h,min),date=new Date(time);
    if(date.getUTCFullYear()===year&&date.getUTCMonth()===Number(m)-1&&date.getUTCDate()===Number(d)&&h>=0&&h<24&&min>=0&&min<60)return time;
  }
  const fallback=Date.parse(row._updateTime||row._createTime||'');return Number.isFinite(fallback)?fallback:null;
}
const title=r=>r.trainName?`${r.trainNo} - ${r.trainName}`:r.trainNo;
function issues(row){
  const set=reportedComponents(row),result=[],has=c=>set.has(c),n=c=>Number(row[c+'Rating'])||0;
  if(['toilet1','toilet2'].some(c=>has(c)&&row[c+'WaterNA']))result.push('Toilet water unavailable');
  if(['toilet1','toilet2'].some(c=>has(c)&&row[c+'Trash']))result.push('Trash overflowing');
  if(['dustbin1','dustbin2'].some(c=>has(c)&&String(row[c+'Status']).toLowerCase()==='unusable'))result.push('Dustbin unusable');
  if(has('coachFloor')&&(String(row.coachFloorStatus).toLowerCase()==='dirty'||n('coachFloor')<=2))result.push('Dirty floors');
  if(['toilet1','toilet2'].some(c=>has(c)&&String(row[c+'Status']).toLowerCase()==='dirty'))result.push('Dirty toilets');
  if(has('generalCoach')&&n('generalCoach')<=2)result.push('Coach cleanliness concern');
  return result;
}
const counts=items=>{const result=new Map();for(const item of items)result.set(item,(result.get(item)||0)+1);return [...result].sort((a,b)=>b[1]-a[1]);};
const score=r=>{const values=[...reportedComponents(r)].map(c=>Number(r[c+'Rating'])||0).filter(n=>n>0);return values.length?values.reduce((a,b)=>a+b,0)/values.length*20:0;};
const reportLabel=count=>`${count} report${count===1?'':'s'}`;

export function buildHomePulse(observations,asOf){
  // Deliberately mirror the existing naive Indian-local submission-time model.
  // This is a pure function: no Firestore scan and no dependence on runner TZ.
  const now=Date.parse(asOf)+19800000;
  if(!Number.isFinite(now))throw Error('invalid_pulse_time');
  const rows=observations.map(data=>({...data,_timestamp:timestamp(data)})).filter(r=>r._timestamp!==null&&reportedComponents(r).size).sort((a,b)=>b._timestamp-a._timestamp);
  const today=rows.filter(r=>Math.floor(r._timestamp/day)===Math.floor(now/day));
  const week=rows.filter(r=>r._timestamp>=now-7*day),recent=rows.filter(r=>r._timestamp>=now-30*day);
  const [label,windowRows]=today.length>=3?['Today',today]:week.length>=5?['This Week',week]:['Recent',recent.length?recent:rows];
  const recentItems=rows.slice(0,3).map(r=>{const date=new Date(r._timestamp);return {title:title(r),subtitle:(r.coachNo?`${r.coachNo} - `:'')+(issues(r)[0]||'Feedback added'),meta:`${months[date.getUTCMonth()]} ${String(date.getUTCDate()).padStart(2,'0')}`,trainNo:r.trainNo,coachNo:r.coachNo||''};});
  const commonItems=counts(windowRows.flatMap(issues)).slice(0,3).map(([issue,n])=>({title:issue,subtitle:reportLabel(n),meta:label,trainNo:'',coachNo:''}));
  const groups=new Map();for(const r of rows.filter(r=>r._timestamp>=now-90*day)){if(!r.trainNo||!r.coachNo)continue;const key=`${r.trainNo}:${r.coachNo}`;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
  const rankings=[...groups.values()].filter(g=>g.length>=2).map(group=>({group,score:group.reduce((n,r)=>n+score(r),0)/group.length}));
  const needsItems=[...rankings].sort((a,b)=>a.score-b.score).slice(0,3).map(({group,score})=>{const r=group[0];return {title:`${r.coachNo} - ${r.trainName||title(r)}`,subtitle:counts(group.flatMap(issues))[0]?.[0]||'Feedback reported',meta:`${Math.round(score)}/100`,trainNo:r.trainNo,coachNo:r.coachNo};});
  const cleanest=[...rankings].sort((a,b)=>b.score-a.score).slice(0,3);
  const cleanItems=cleanest.length&&cleanest[0].score>=76?cleanest.map(({group,score})=>{const r=group[0];return {title:`${r.coachNo} - ${r.trainName||title(r)}`,subtitle:`${(score/20).toFixed(1)} star average`,meta:`${group.length} reports`,trainNo:r.trainNo,coachNo:r.coachNo};}):[];
  const active=counts(windowRows.map(r=>r.trainNo)).filter(([,n])=>n>=2).slice(0,3);
  const activeItems=active.length>=2?active.map(([trainNo,n])=>({title:title(windowRows.find(r=>r.trainNo===trainNo)),subtitle:reportLabel(n),meta:label,trainNo,coachNo:''})):[];
  const slides=[
    {type:'recent_reports',title:'Recent Community Reports',subtitle:'Latest coach hygiene reports',items:recentItems},
    {type:'common_issues',title:'Common Issues',subtitle:'Based on recent reports',items:commonItems},
    {type:'needs_attention',title:'Needs Attention',subtitle:'Lowest hygiene scores in the last 90 days',items:needsItems},
    {type:'active_trains',title:'Most Active Trains',subtitle:`Trains with multiple reports - ${label}`,items:activeItems},
    {type:'cleanest_coaches',title:'Cleanest Recent Coaches',subtitle:'Highest-rated coaches (last 90 days)',items:cleanItems}
  ].filter(s=>s.items.length);
  return {updatedAt:new Date(now).toISOString().slice(0,19),freshnessLabel:label,totalReportsInWindow:windowRows.length,slides};
}
