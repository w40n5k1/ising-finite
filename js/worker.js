// By Bruno Mota - METAbio
// worker.js -- runs the simulation actor off the main thread.
importScripts('ising-core.js' + self.location.search);
const actor = IsingCore.createActor(function (m) {
  if (m.type === 'frame') self.postMessage(m, [m.spins.buffer, m.trace.min.buffer, m.trace.max.buffer]);
  else self.postMessage(m);
}, { now: function () { return performance.now(); }, budgetMs: 30, seed: (Date.now() ^ (Math.random() * 4294967296)) >>> 0 });
self.onmessage = function (e) { actor.receive(e.data); };
