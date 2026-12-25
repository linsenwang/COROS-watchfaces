"use strict";
const studioIcon = (name) => {
  const paths = {
    upload:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',folder:'M3 19V5h7l2 3h9v4M3 19l3-8h16l-3 8Z',save:'M4 21V3h12l4 4v14ZM8 3v6h7V3M8 21v-8h8v8',
    export:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',import:'M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5',
    help:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M9.5 9a2.5 2.5 0 1 1 3.5 2.3q-1 .6-1 2M12 17h.01',
    plus:'M5 12h14M12 5v14',minus:'M5 12h14',close:'M6 6l12 12M6 18 18 6',down:'M6 9l6 6 6-6',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    mountain:'M2 19 10 5l4 7 3-4 6 11ZM7 11l3 2 2-2',fit:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
    pointer:'M4 3l6 18 3-8 8-3Z',hand:'M7 13V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-12 5l-5-7q0-3 3-1l2 2',
    undo:'M4 11h11a5 5 0 0 1 0 10h-4M10 5l-6 6 6 6',redo:'M20 11H9a5 5 0 0 0 0 10h4M14 5l6 6-6 6',
    snap:'M4 4v10a8 8 0 0 0 16 0V4h-5v10a3 3 0 0 1-6 0V4ZM4 9h5m6 0h5',
    grid:'M3 3h18v18H3ZM3 12h18M12 3v18',play:'M6 3l14 9-14 9Z',
    reset:'M4 11a8 8 0 1 1 2 7M4 5v6h6',sliders:'M3 8h5m4 0h9M3 16h10m4 0h4M12 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0m5 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    image:'M3 4h18v16H3ZM3 17l5-5 4 4 4-6 5 6M10 9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    eye:'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    off:'M3 3l18 18M5 7l-3 5q7 10 15 5m-7-12q7-1 12 7l-2 3',
    lock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3M12 15v2',
    unlock:'M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8-1M12 15v2',
    heart:'M12 21 3 12C-2 5 7 0 12 7c5-7 14-2 9 5Z',flame:'M10 3q8 3 5 10l4-4q6 12-7 12Q0 20 6 10l2 3q4-4 2-10Z',
    battery:'M2 7h17v10H2ZM22 10v4M6 10v4m3-4v4m3-4v4',
    calendar:'M3 5h18v16H3ZM3 10h18M8 3v5m8-5v5M8 15h2m4 0h2',
    text:'M4 8V4h16v4m-8-4v16m-4 0h8',clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2'
  };
  return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+(paths[name]||paths.grid)+'"/></svg>';
};
document.querySelectorAll('[data-icon]').forEach(el=>{
  if (!el.textContent) el.setAttribute('aria-label',el.title);
  el.insertAdjacentHTML('afterbegin',studioIcon(el.dataset.icon));
});
