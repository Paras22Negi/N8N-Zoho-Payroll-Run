// A small stand-in for Luxon's DateTime, the `DateTime` global that n8n gives Code nodes and
// expressions. It is NOT Luxon. It covers only what this workflow's code and expressions use:
//
//   DateTime.now(), DateTime.fromFormat(text, fmt), DateTime.fromISO(text), DateTime.fromMillis(ms)
//   .setZone(zone)  .plus()/.minus({ years, months, weeks, days, hours, minutes, seconds, milliseconds })
//   .startOf()/.endOf('year' | 'month' | 'day' | 'hour' | 'minute' | 'second')
//   .toFormat() with the tokens yyyy yy MMMM MMM MM M dd d HH H mm ss SSS EEE and 'quoted text'
//   .toISO() .toISODate() .toMillis() .valueOf() .toJSDate() and the year/month/day/... getters
//
// It follows Luxon's rules where they matter here:
//   - every DateTime lives in a time zone; the default is Settings.defaultZone, the way n8n sets it
//     to the workflow timezone (Asia/Kolkata for this workflow);
//   - months/years are added on the local calendar and the day is clamped to the end of the month
//     (31 Mar minus 1 month = 28/29 Feb); days are added on the local calendar too; hours and
//     smaller units are added as absolute time;
//   - an unparsable fromFormat() gives an invalid DateTime whose valueOf() is NaN, so comparisons
//     with it are false;
//   - Settings.now() is the clock, so tests can freeze it.
//
// No Luxon copy was available on this machine and the tests must not need `npm install`, so this
// shim was written instead. Time-zone offsets come from the platform's Intl data.

export const Settings = {
  defaultZone: 'Asia/Kolkata',
  now: () => Date.now(),
};

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const normZone = (z) => {
  if (z == null || z === 'default') return normZone(Settings.defaultZone);
  if (/^utc$/i.test(z)) return 'UTC';
  return z;
};

const formatters = new Map();
function partsAt(ts, zone) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formatters.set(zone, f);
  }
  const p = {};
  for (const { type, value } of f.formatToParts(new Date(ts))) if (type !== 'literal') p[type] = Number(value);
  return {
    year: p.year, month: p.month, day: p.day, hour: p.hour === 24 ? 0 : p.hour, minute: p.minute, second: p.second,
    millisecond: ((ts % 1000) + 1000) % 1000,
  };
}

const utcOf = (c) => Date.UTC(c.year, c.month - 1, c.day, c.hour ?? 0, c.minute ?? 0, c.second ?? 0, c.millisecond ?? 0);
const offsetMs = (ts, zone) => utcOf(partsAt(ts, zone)) - ts;

function tsFromLocal(c, zone) {
  const guess = utcOf(c);
  let ts = guess - offsetMs(guess, zone);
  ts = guess - offsetMs(ts, zone);
  return ts;
}

const daysInMonth = (year, month) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (n, w = 2) => String(n).padStart(w, '0');

const UNIT = {
  year: 'years', years: 'years', quarter: 'quarters', quarters: 'quarters', month: 'months', months: 'months',
  week: 'weeks', weeks: 'weeks', day: 'days', days: 'days', hour: 'hours', hours: 'hours',
  minute: 'minutes', minutes: 'minutes', second: 'seconds', seconds: 'seconds',
  millisecond: 'milliseconds', milliseconds: 'milliseconds',
};

const TOKEN_RE = /'[^']*'|yyyy|yy|MMMM|MMM|MM|M|dd|d|HH|H|mm|ss|SSS|EEE/g;

export class DateTime {
  constructor(ts, zone, reason = null) {
    this.zone = normZone(zone);
    this.ts = Number.isFinite(ts) ? ts : NaN;
    this.isValid = Number.isFinite(this.ts);
    this.invalidReason = this.isValid ? null : (reason || 'invalid');
    this.c = this.isValid ? partsAt(this.ts, this.zone) : null;
  }

  // ---- factories -----------------------------------------------------------------------------
  static now() { return new DateTime(Settings.now(), Settings.defaultZone); }
  static invalid(reason) { return new DateTime(NaN, Settings.defaultZone, reason); }
  static fromMillis(ms, opts = {}) { return new DateTime(ms, opts.zone); }
  static fromJSDate(d, opts = {}) { return new DateTime(d.valueOf(), opts.zone); }
  static fromObject(obj, opts = {}) {
    const zone = normZone(opts.zone);
    const c = { year: obj.year, month: obj.month ?? 1, day: obj.day ?? 1, hour: obj.hour ?? 0, minute: obj.minute ?? 0, second: obj.second ?? 0, millisecond: obj.millisecond ?? 0 };
    return new DateTime(tsFromLocal(c, zone), zone);
  }

  static fromFormat(text, fmt, opts = {}) {
    const zone = normZone(opts.zone);
    const order = [];
    let src = '';
    let last = 0;
    for (const m of fmt.matchAll(TOKEN_RE)) {
      src += fmt.slice(last, m.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      last = m.index + m[0].length;
      const t = m[0];
      if (t.startsWith("'")) { src += t.slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); continue; }
      order.push(t);
      src += {
        yyyy: '(\\d{4})', yy: '(\\d{2})', MMMM: '([A-Za-z]+)', MMM: '([A-Za-z]{3})', MM: '(\\d{2})', M: '(\\d{1,2})',
        dd: '(\\d{2})', d: '(\\d{1,2})', HH: '(\\d{2})', H: '(\\d{1,2})', mm: '(\\d{2})', ss: '(\\d{2})', SSS: '(\\d{3})', EEE: '([A-Za-z]{3})',
      }[t];
    }
    src += fmt.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = new RegExp(`^${src}$`).exec(String(text ?? ''));
    if (!m) return DateTime.invalid('unparsable');
    const c = { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, millisecond: 0 };
    order.forEach((t, i) => {
      const v = m[i + 1];
      if (t === 'yyyy') c.year = Number(v);
      else if (t === 'yy') c.year = 2000 + Number(v);
      else if (t === 'MMM') c.month = MONTHS_SHORT.findIndex((x) => x.toLowerCase() === v.toLowerCase()) + 1;
      else if (t === 'MMMM') c.month = MONTHS_LONG.findIndex((x) => x.toLowerCase() === v.toLowerCase()) + 1;
      else if (t === 'MM' || t === 'M') c.month = Number(v);
      else if (t === 'dd' || t === 'd') c.day = Number(v);
      else if (t === 'HH' || t === 'H') c.hour = Number(v);
      else if (t === 'mm') c.minute = Number(v);
      else if (t === 'ss') c.second = Number(v);
      else if (t === 'SSS') c.millisecond = Number(v);
    });
    if (c.month < 1 || c.month > 12 || c.day < 1 || c.day > daysInMonth(c.year, c.month) || c.hour > 23 || c.minute > 59 || c.second > 59) {
      return DateTime.invalid('unit out of range');
    }
    return new DateTime(tsFromLocal(c, zone), zone);
  }

  static fromISO(text, opts = {}) {
    const s = String(text ?? '');
    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) {
      const ms = Date.parse(s);
      return Number.isFinite(ms) ? new DateTime(ms, opts.zone) : DateTime.invalid('unparsable');
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?)?$/.exec(s);
    if (!m) return DateTime.invalid('unparsable');
    return DateTime.fromObject({
      year: +m[1], month: +m[2], day: +m[3], hour: +(m[4] ?? 0), minute: +(m[5] ?? 0), second: +(m[6] ?? 0),
      millisecond: +((m[7] ?? '0').padEnd(3, '0')),
    }, opts);
  }

  // ---- getters ---------------------------------------------------------------------------------
  get year() { return this.c?.year ?? NaN; }
  get month() { return this.c?.month ?? NaN; }
  get day() { return this.c?.day ?? NaN; }
  get hour() { return this.c?.hour ?? NaN; }
  get minute() { return this.c?.minute ?? NaN; }
  get second() { return this.c?.second ?? NaN; }
  get millisecond() { return this.c?.millisecond ?? NaN; }
  get weekday() { return this.isValid ? ((new Date(Date.UTC(this.year, this.month - 1, this.day)).getUTCDay() + 6) % 7) + 1 : NaN; }
  get daysInMonth() { return this.isValid ? daysInMonth(this.year, this.month) : NaN; }
  get zoneName() { return this.zone; }
  get offset() { return this.isValid ? offsetMs(this.ts, this.zone) / 60000 : NaN; }

  // ---- math --------------------------------------------------------------------------------------
  setZone(zone) { return new DateTime(this.ts, zone); }

  plus(dur) { return this.#shift(dur, 1); }
  minus(dur) { return this.#shift(dur, -1); }

  #shift(dur, sign) {
    if (!this.isValid) return this;
    const d = {};
    for (const [k, v] of Object.entries(dur || {})) {
      const u = UNIT[k];
      if (!u) throw new Error(`luxon-shim: unsupported duration unit "${k}"`);
      d[u] = (d[u] || 0) + sign * Number(v);
    }
    const c = { ...this.c };
    const months = (d.years || 0) * 12 + (d.quarters || 0) * 3 + (d.months || 0);
    if (months) {
      const total = c.year * 12 + (c.month - 1) + months;
      c.year = Math.floor(total / 12);
      c.month = (total % 12 + 12) % 12 + 1;
      c.day = Math.min(c.day, daysInMonth(c.year, c.month));
    }
    const days = (d.weeks || 0) * 7 + (d.days || 0);
    if (days) {
      const nd = new Date(Date.UTC(c.year, c.month - 1, c.day + days));
      c.year = nd.getUTCFullYear(); c.month = nd.getUTCMonth() + 1; c.day = nd.getUTCDate();
    }
    let ts = months || days ? tsFromLocal(c, this.zone) : this.ts;
    ts += (d.hours || 0) * 3600e3 + (d.minutes || 0) * 60e3 + (d.seconds || 0) * 1e3 + (d.milliseconds || 0);
    return new DateTime(ts, this.zone);
  }

  startOf(unit) {
    if (!this.isValid) return this;
    const u = UNIT[unit];
    const c = { ...this.c };
    switch (u) {
      case 'years': c.month = 1; // falls through
      case 'months': c.day = 1; // falls through
      case 'days': c.hour = 0; // falls through
      case 'hours': c.minute = 0; // falls through
      case 'minutes': c.second = 0; // falls through
      case 'seconds': c.millisecond = 0; break;
      default: throw new Error(`luxon-shim: startOf("${unit}") is not supported`);
    }
    return new DateTime(tsFromLocal(c, this.zone), this.zone);
  }

  endOf(unit) {
    if (!this.isValid) return this;
    return this.startOf(unit).plus({ [UNIT[unit]]: 1 }).minus({ milliseconds: 1 });
  }

  // ---- output -----------------------------------------------------------------------------------
  toFormat(fmt) {
    if (!this.isValid) return 'Invalid DateTime';
    const c = this.c;
    return fmt.replace(TOKEN_RE, (t) => {
      switch (t) {
        case 'yyyy': return pad(c.year, 4);
        case 'yy': return pad(c.year % 100);
        case 'MMMM': return MONTHS_LONG[c.month - 1];
        case 'MMM': return MONTHS_SHORT[c.month - 1];
        case 'MM': return pad(c.month);
        case 'M': return String(c.month);
        case 'dd': return pad(c.day);
        case 'd': return String(c.day);
        case 'HH': return pad(c.hour);
        case 'H': return String(c.hour);
        case 'mm': return pad(c.minute);
        case 'ss': return pad(c.second);
        case 'SSS': return pad(c.millisecond, 3);
        case 'EEE': return WEEKDAYS_SHORT[this.weekday - 1];
        default: return t.slice(1, -1); // 'quoted text'
      }
    });
  }

  toISODate() { return this.isValid ? this.toFormat('yyyy-MM-dd') : null; }
  toISO() {
    if (!this.isValid) return null;
    const off = this.offset;
    const sign = off < 0 ? '-' : '+';
    const a = Math.abs(off);
    return `${this.toFormat("yyyy-MM-dd'T'HH:mm:ss.SSS")}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }
  toMillis() { return this.ts; }
  valueOf() { return this.ts; }
  toJSDate() { return new Date(this.ts); }
  toString() { return this.isValid ? this.toISO() : 'Invalid DateTime'; }
  toJSON() { return this.toISO(); }
}
