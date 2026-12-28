// Capiz › Chat: what the empty chat says. Another greeting each time, and some of them know what time it is. The texts: `hello…` in strings-hello.mjs.
const ANY = ['Into', 'Cooking', 'Ask', 'Hear', 'Mabuhay', 'Fresh', 'Mind', 'Untangle', 'Curious', 'Wild', 'Where', 'Stuck'];
/** [from this hour on, the greeting]. Before the first one it is still night. */
const HOURS = [[5, 'Morning'], [12, 'Afternoon'], [17, 'Evening'], [22, 'Night']];

export const greetingAt = (hour) => HOURS.findLast(([from]) => hour >= from)?.[1] ?? 'Night';

/** Whether it speaks of a time that is over. */
export const isPast = (name, hour = new Date().getHours()) => HOURS.some(([, at]) => at === name) && name !== greetingAt(hour);

/** A function that names the next greeting: never the one before, and about every fourth one is about the time of day. */
export function createGreetings({ random = Math.random, hour = () => new Date().getHours() } = {}) {
  let last = '';
  return () => {
    const now = greetingAt(hour());
    const list = ANY.filter((name) => name !== last);
    last = last !== now && random() < 0.25 ? now : list[Math.floor(random() * list.length)];
    return last;
  };
}
