// Only on the page that score_desk.py serves. It takes in a changed folder by loading the page again, once nothing is
// playing and no played notes are waiting for Quote, and goes back to the same place.
(async () => {
  const KEPT = "score-desk", ready = async () => { while (!window.desk) await new Promise(ok => setTimeout(ok, 50)); };
  await ready();
  const kept = sessionStorage.getItem(KEPT);
  if (kept) { sessionStorage.removeItem(KEPT); desk.restore(JSON.parse(kept)); }
  setInterval(async () => {
    const mark = await fetch("/mark").then(answer => answer.text()).catch(() => MARK);
    if (mark === MARK || desk.state.playing || desk.state.played.length) return;
    sessionStorage.setItem(KEPT, JSON.stringify(desk.settings()));
    location.reload();
  }, 2000);
})();
