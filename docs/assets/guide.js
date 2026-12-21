// Shared behaviour for the user guide and the developer guide:
// screenshot lightbox, mobile contents menu, and highlighting the current section.
(function () {
  // Lightbox
  var box = document.getElementById('lightbox');
  var img = document.getElementById('lightbox-img');
  var cap = document.getElementById('lightbox-caption');
  var closeBtn = document.getElementById('lightbox-close');
  var lastFocus = null;
  function open(link) {
    var thumb = link.querySelector('img');
    img.src = link.getAttribute('href');
    img.alt = thumb ? thumb.alt : '';
    var fc = link.closest('figure') && link.closest('figure').querySelector('figcaption');
    cap.textContent = fc ? fc.textContent : '';
    lastFocus = document.activeElement;
    box.hidden = false; box.classList.add('open');
    document.body.style.overflow = 'hidden';
    closeBtn.focus();
  }
  function close() {
    box.classList.remove('open'); box.hidden = true;
    document.body.style.overflow = '';
    img.removeAttribute('src');
    if (lastFocus) lastFocus.focus();
  }
  if (box && img && cap && closeBtn) {
    document.querySelectorAll('figure .shot').forEach(function (link) {
      link.setAttribute('aria-label', 'Open full-size screenshot: ' + (link.querySelector('img') || {}).alt);
      link.addEventListener('click', function (e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey) return;
        e.preventDefault(); open(link);
      });
    });
    closeBtn.addEventListener('click', close);
    box.addEventListener('click', function (e) { if (e.target === box) close(); });
    document.addEventListener('keydown', function (e) {
      if (box.hidden) return;
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') { e.preventDefault(); closeBtn.focus(); }
    });
  }

  // Mobile menu
  var sidebar = document.getElementById('sidebar');
  var menu = document.querySelector('.menu-button');
  if (sidebar && menu) {
    menu.addEventListener('click', function () {
      var openNow = sidebar.classList.toggle('open');
      menu.setAttribute('aria-expanded', String(openNow));
    });
    document.querySelectorAll('.toc a').forEach(function (a) {
      a.addEventListener('click', function () { sidebar.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); });
    });
  }

  // Highlight the current section in the contents (links to this page only)
  var links = Array.prototype.slice.call(document.querySelectorAll('.toc a[href^="#"]'));
  var targets = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); }).filter(Boolean);
  var toTop = document.querySelector('.to-top');
  function update() {
    if (!targets.length) return;
    var y = window.scrollY + 120, current = targets[0];
    targets.forEach(function (t) { if (t.getBoundingClientRect().top + window.scrollY <= y) current = t; });
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) current = targets[targets.length - 1];
    links.forEach(function (a) {
      var on = current && a.getAttribute('href') === '#' + current.id;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
    if (toTop) toTop.classList.toggle('show', window.scrollY > 600);
  }
  var ticking = false;
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; requestAnimationFrame(function () { update(); ticking = false; }); }
  }, { passive: true });
  window.addEventListener('resize', update);
  // Diagrams and images change the page height as they load.
  window.addEventListener('load', update);
  update();
})();
