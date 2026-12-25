// Browsers slow a hidden tab's own timers to one tick per second, and after a
// few minutes to one per minute. Worker timers keep their pace, so the mint
// engine is driven from here.
let timer = null;
self.onmessage = (event) => {
  clearInterval(timer);
  timer = setInterval(() => self.postMessage(0), Math.max(50, Number(event.data) || 100));
};
