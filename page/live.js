// Only on the page that score_deck.py serves. It takes in a changed folder by loading the page again, once nothing is
// playing and no played notes are waiting for Quote, and goes back to the same place.
(async () => {
  const KEPT = "score-deck", ready = async () => { while (!window.deck) await new Promise(ok => setTimeout(ok, 50)); };
  await ready();
  const kept = sessionStorage.getItem(KEPT);
  if (kept) { sessionStorage.removeItem(KEPT); deck.restore(JSON.parse(kept)); }
  setInterval(async () => {
    const mark = await fetch("/mark").then(answer => answer.text()).catch(() => MARK);
    if (mark === MARK || deck.state.playing || deck.state.played.length) return;
    sessionStorage.setItem(KEPT, JSON.stringify(deck.settings()));
    location.reload();
  }, 2000);
})();
