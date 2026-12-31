(() => {
  const box = document.querySelector('.topic-rail');
  if (!box) return;
  const list = box.querySelector('.topic-list');
  const items = [...list.querySelectorAll('.topic-card')];
  if (!items.length) return;
  const prev = box.querySelector('.topic-prev');
  const next = box.querySelector('.topic-next');
  const tools = box.querySelector('.topic-tools');
  const count = box.querySelector('.topic-count');
  const progress = box.querySelector('.topic-progress');
  const step = () => items.length > 1 ? items[1].offsetLeft - items[0].offsetLeft : list.clientWidth;
  function sync() {
    const max = list.scrollWidth - list.clientWidth;
    const index = Math.round(list.scrollLeft / step());
    const visible = Math.max(1, Math.floor((list.clientWidth + 1) / step() + .15));
    const last = list.scrollLeft >= max - 2 ? items.length : Math.min(index + visible, items.length);
    tools.hidden = progress.hidden = max < 2;
    prev.disabled = list.scrollLeft < 2;
    next.disabled = list.scrollLeft >= max - 2;
    count.textContent = (visible > 1 ? (index+1) + '–' + last : last) + ' / ' + items.length;
    progress.style.setProperty('--position', (list.scrollLeft + list.clientWidth) / list.scrollWidth);
  }
  const move = direction => list.scrollBy({left:direction * step()});
  prev.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  list.addEventListener('keydown', e => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const delta = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    const index = items.indexOf(e.target);
    if (index < 0) move(delta);
    else items[index + delta]?.focus();
  });
  list.addEventListener('scroll', sync, {passive:true});
  new ResizeObserver(sync).observe(list);
  sync();
})();
