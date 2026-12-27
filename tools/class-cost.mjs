// What one class change costs on a running Spotify, in ms (median of 30), on the parts Spotify changes most.
// Usage: node tools/class-cost.mjs   Should be about 1 ms or less; tens of ms means a style rule reaches everything.
import { execFileSync } from 'node:child_process';
const probe = `(() => {
  const cost = (name) => {
    const n = document.querySelector(name), took = [];
    if (!n) return name + ' missing';
    for (let i = 0; i < 30; i++) {
      document.body.offsetWidth;
      const t = performance.now();
      n.classList.toggle('tess-class-cost');
      getComputedStyle(document.body.lastElementChild).color;
      n.offsetWidth;
      took.push(performance.now() - t);
    }
    n.classList.remove('tess-class-cost');
    return name + ' ' + took.sort((a, b) => a - b)[15].toFixed(2);
  };
  return document.querySelectorAll('*').length + ' elements; ' + ['html', '#main-view', '#Desktop_LeftSidebar_Id', '#tess-bar'].map(cost).join('; ');
})()`;
console.log(execFileSync('node', [new URL('./cdp.mjs', import.meta.url).pathname, 'eval', probe], { encoding: 'utf8' }).trim());
