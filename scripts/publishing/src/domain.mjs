export const COMPONENTS = ['generalCoach','coachFloor','dustbin1','dustbin2','toilet1','toilet2'];
export const MAX_RECORD_BYTES = 16 * 1024;
export const MAX_PART_BYTES = 48 * 1024;

export class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}
export const utf8Bytes = value => new TextEncoder().encode(value).length;
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const number = (record, field, fallback = 3) => {
  const value = Number(record[field]);
  return Number.isFinite(value) ? value : fallback;
};

export function reportedComponents(record) {
  const declared = Array.isArray(record.reportedComponents)
    ? record.reportedComponents.filter(component => COMPONENTS.includes(component)) : [];
  if (declared.length) return new Set(declared);
  if (record.sourceType !== 'x_complaint' && !String(record.userId || '').includes('auto_x_seed_')) {
    return new Set(COMPONENTS);
  }
  const result = new Set();
  if (number(record,'coachFloorRating') !== 3 || record.coachFloorStatus === 'Dirty') result.add('coachFloor');
  for (const prefix of ['dustbin1','dustbin2']) {
    if (number(record,`${prefix}Rating`) !== 3 || record[`${prefix}Status`] === 'Unusable') result.add(prefix);
  }
  for (const prefix of ['toilet1','toilet2']) {
    if (number(record,`${prefix}Rating`) !== 3 || record[`${prefix}Status`] === 'Dirty' ||
        record[`${prefix}WaterNA`] === true || record[`${prefix}Trash`] === true) result.add(prefix);
  }
  if (number(record,'generalCoachRating') !== 3 && !result.size) result.add('generalCoach');
  return result;
}

export function journeyDay(value) {
  const match = String(value || '').replaceAll('/','-').match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (!match) return null;
  const [,day,month,year] = match;
  const result = `${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
  return Number.isNaN(Date.parse(result)) ? null : result;
}

export function submissionTimestamp(record) {
  const date = journeyDay(record.date);
  const time = /^\d{2}:\d{2}$/.test(record.time || '') ? record.time : '00:00';
  // Legacy Android date/time fields represent Indian local submission time.
  const timestamp = date ? Date.parse(`${date}T${time}:00+05:30`) : NaN;
  return Number.isFinite(timestamp) ? timestamp : null;
}

function bucket() {
  return { feedbackCount:0, sumGeneralRating:0, sumFloorRating:0, sumToiletRating:0, sumDustbinRating:0,
    ratingCounts:{generalCoach:0,coachFloor:0,toilet:0,dustbin:0},
    statusCounts:{coachFloorStatus:{},toilet1Status:{},toilet2Status:{},dustbin1Status:{},dustbin2Status:{}},
    booleanCounts:{toilet1Trash:0,toilet2Trash:0,toilet1WaterNA:0,toilet2WaterNA:0}, feedbacksByDate:{} };
}

function add(bucket, record, components) {
  bucket.feedbackCount++;
  for (const [component,sum,count] of [
    ['generalCoach','sumGeneralRating','generalCoach'],['coachFloor','sumFloorRating','coachFloor'],
    ['toilet1','sumToiletRating','toilet'],['toilet2','sumToiletRating','toilet'],
    ['dustbin1','sumDustbinRating','dustbin'],['dustbin2','sumDustbinRating','dustbin']]) {
    if (components.has(component) && own(record,`${component}Rating`)) {
      const value = Number(record[`${component}Rating`]);
      if (Number.isFinite(value)) { bucket[sum] += value; bucket.ratingCounts[count]++; }
    }
  }
  for (const field of Object.keys(bucket.statusCounts)) {
    if (components.has(field.replace(/Status$/,'')) && record[field]) {
      const value = String(record[field]);
      bucket.statusCounts[field][value] = (bucket.statusCounts[field][value] || 0) + 1;
    }
  }
  for (const field of Object.keys(bucket.booleanCounts)) {
    const component = field.startsWith('toilet1') ? 'toilet1' : 'toilet2';
    if (components.has(component) && record[field] === true) bucket.booleanCounts[field]++;
  }
  const date = journeyDay(record.journeyDate);
  if (date) bucket.feedbacksByDate[date] = (bucket.feedbacksByDate[date] || 0) + 1;
}

function finalize(bucket) {
  for (const [key,sum,count] of [['avgGeneralRating','sumGeneralRating','generalCoach'],
    ['avgFloorRating','sumFloorRating','coachFloor'],['avgToiletRating','sumToiletRating','toilet'],
    ['avgDustbinRating','sumDustbinRating','dustbin']]) {
    bucket[key] = bucket.ratingCounts[count] ? bucket[sum] / bucket.ratingCounts[count] : 0;
  }
  return bucket;
}

function appCoach(coachNo, records) {
  // Firestore queries use document-name order by default. Preserve that order
  // so tied condition statuses retain the existing Android first-seen behaviour.
  records = [...records].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const entries = records.filter(({data}) => !!data.date);
  const values = (component,field) => entries.filter(({data}) => reportedComponents(data).has(component)).map(({data}) => data[field]);
  const average = values => values.length ? values.reduce((sum,value) => sum + (Number(value) || 0),0) / values.length : 0;
  const mostCommon = values => {
    const counts = new Map();
    for (const value of values) if (typeof value === 'string' && value.trim()) counts.set(value,(counts.get(value)||0)+1);
    let best = '', count = 0;
    for (const [value,n] of counts) if (n > count) { best = value; count = n; }
    return best;
  };
  const result = {coachNo, feedbackCount:entries.length,
    lastUpdated:entries.length ? entries.reduce((latest,{data}) => Math.max(latest,submissionTimestamp(data) || 0),0) : null,
    coachRating:average(values('generalCoach','generalCoachRating')),
    floorRating:average(values('coachFloor','coachFloorRating')),
    toiletRating:average(entries.flatMap(({data}) => [...reportedComponents(data)].filter(c => c === 'toilet1' || c === 'toilet2').map(c=>data[`${c}Rating`]))) };
  for (const component of ['dustbin1','dustbin2','toilet1','toilet2']) {
    result[`${component}Rating`] = average(values(component,`${component}Rating`));
    result[`${component}Status`] = mostCommon(values(component,`${component}Status`));
    if (component.startsWith('toilet')) {
      for (const suffix of ['WaterNA','Trash']) result[`${component}${suffix}`] = values(component,`${component}${suffix}`).some(v => v === true);
    }
  }
  return entries.length ? result : null;
}

export function aggregateRecords(records) {
  const statsByTrain = {};
  const grouped = new Map();
  const overallStats = {totalFeedbacks:records.length,feedbacksByDate:{}};
  for (const {id,data:record} of records) {
    if (!record.trainNo || record.generalCoachRating === undefined) continue;
    const trainNo = String(record.trainNo);
    const train = statsByTrain[trainNo] ||= {trainName:record.trainName || 'N/A',...bucket(),coachStats:{}};
    const components = reportedComponents(record);
    add(train,record,components);
    const date = journeyDay(record.journeyDate);
    if (date) overallStats.feedbacksByDate[date] = (overallStats.feedbacksByDate[date] || 0) + 1;
    if (record.coachNo) {
      const coach = train.coachStats[record.coachNo] ||= bucket();
      add(coach,record,components);
      const group = `${trainNo}\0${record.coachNo}`;
      if (!grouped.has(group)) grouped.set(group,[]);
      grouped.get(group).push({id,data:record});
    }
  }
  const appSummaries = {};
  for (const [trainNo,train] of Object.entries(statsByTrain)) {
    finalize(train);
    const coaches = [];
    for (const [coachNo,coach] of Object.entries(train.coachStats)) {
      finalize(coach);
      const summary = appCoach(coachNo,grouped.get(`${trainNo}\0${coachNo}`) || []);
      if (summary) coaches.push(summary);
    }
    coaches.sort((a,b) => a.coachNo < b.coachNo ? -1 : a.coachNo > b.coachNo ? 1 : 0);
    appSummaries[trainNo] = {trainNo,trainName:train.trainName,feedbackCount:train.feedbackCount,
      train:{coachRating:train.avgGeneralRating,toiletRating:train.avgToiletRating,floorRating:train.avgFloorRating},coaches};
  }
  return {statsByTrain,overallStats,appSummaries};
}

export function splitUtf8(text, maximum = MAX_PART_BYTES) {
  if (!Number.isInteger(maximum) || maximum < 4) throw new Error('invalid_part_size');
  const parts = []; let part = '', size = 0;
  for (const character of text) {
    const next = utf8Bytes(character);
    if (size + next > maximum) { parts.push(part); part = ''; size = 0; }
    part += character; size += next;
  }
  if (part || !parts.length) parts.push(part);
  return parts;
}

export async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
}

export function stableJson(value) {
  if(Array.isArray(value))return `[${value.map(stableJson).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(key=>`${JSON.stringify(key)}:${stableJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export function firestoreQuotaDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
