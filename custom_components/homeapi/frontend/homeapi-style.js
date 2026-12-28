// The look of homeapi-card: a printed menu and a till receipt on a gingham tablecloth.

/** Fonts cannot be declared inside a shadow root, so the card adds these rules to the document once. */
export const FONTS = (base) => `
  @font-face { font-family: "HG Display"; src: url("${base}/abril-fatface.woff2") format("woff2"); font-display: swap; }
  @font-face { font-family: "HG Text"; src: url("${base}/figtree.woff2") format("woff2"); font-weight: 300 900; font-display: swap; }
  @font-face { font-family: "HG Ticket"; src: url("${base}/courier-prime-400.woff2") format("woff2"); font-display: swap; }
  @font-face { font-family: "HG Ticket"; src: url("${base}/courier-prime-700.woff2") format("woff2"); font-weight: 700; font-display: swap; }`;

export const STYLE = `
  :host { display: block; color-scheme: light;
    --ink: #16181d; --paper: #eceae6; --cloth: #0d1a33; --check: rgba(28, 58, 112, .55); --blue: #234f9b; --red: #c32c1a; --tab: #a9b6cd; --soft: rgba(22, 24, 29, .08); }
  :host(.claro) { --paper: #fff; --cloth: #f4f7fc; --check: rgba(47, 99, 184, .5); --tab: #d9e3f3; }
  *, *::before, *::after { box-sizing: border-box; min-width: 0; }
  h1, h2, h3, p { margin: 0; }
  button, input, textarea { font: inherit; color: inherit; }
  button { background: none; border: 0; padding: 0; cursor: pointer; text-align: inherit; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
  button:disabled { cursor: default; }
  button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  .cloth { font: 16px/1.4 "HG Text", system-ui, sans-serif; color: var(--ink); border-radius: 18px; overflow: hidden; padding: 0 14px 26px;
    background: repeating-linear-gradient(90deg, transparent 0 22px, var(--check) 22px 44px),
      repeating-linear-gradient(0deg, transparent 0 22px, var(--check) 22px 44px), var(--cloth); }
  .in { max-width: 640px; margin: 0 auto; }
  .tabs { display: flex; gap: 6px; padding: 16px 8px 0; }
  .tabs button { background: var(--tab); min-height: 46px; padding: 4px 15px 0; border-radius: 12px 12px 0 0; font-weight: 600; display: flex; align-items: center; gap: 7px; }
  .tabs [aria-selected="true"] { background: var(--paper); }
  .num { font-size: 14px; min-width: 22px; height: 22px; padding: 0 6px; border-radius: 11px; background: var(--red); color: #fff; display: inline-grid; place-items: center; font-weight: 700; }
  .paper { background: var(--paper); padding: 24px 20px 26px; border-radius: 4px; }
  .paper h1 { font: 400 clamp(32px, 10vw, 40px)/1 "HG Display", Georgia, serif; text-align: center; text-wrap: balance; overflow-wrap: anywhere; }
  .sub { text-align: center; font-size: 15px; margin-top: 8px; }
  .link { min-height: 44px; padding: 0 10px; font-weight: 700; color: var(--blue); }
  .hint { font-size: 14px; opacity: .75; margin-top: 8px; }
  .empty { padding: 18px 0; text-align: center; opacity: .75; }
  .msg { padding: 10px 14px; border-radius: 10px; background: #f6d9d4; color: #6e1509; margin: 12px 0 0; font-weight: 500; }

  .day { display: grid; grid-template-columns: 62px 1fr; gap: 12px; padding: 10px 0; border-top: 1.5px solid var(--ink); }
  @media (max-width: 380px) { .paper { padding-inline: 16px; } .day { grid-template-columns: 50px 1fr; gap: 8px; } }
  .day.first { margin-top: 10px; }
  .day.past { opacity: .5; }
  .date { font: 400 30px/1 "HG Display", Georgia, serif; padding-top: 6px; }
  .date small { display: block; font: 600 14px/1.2 "HG Text", system-ui, sans-serif; margin-bottom: 3px; }
  .day.today .date { color: var(--red); }
  .slot { display: flex; align-items: center; width: 100%; min-height: 46px; gap: 8px; font-size: 18px; line-height: 1.2; font-weight: 600; padding: 6px 0; border-radius: 6px; }
  .slot .name { overflow-wrap: break-word; min-width: min-content; }
  .slot::after { content: ""; order: 1; flex: 1 1 14px; min-width: 14px; border-bottom: 2px dotted rgba(22, 24, 29, .4); transform: translateY(5px); }
  .slot small { order: 2; flex: none; font-size: 14px; font-weight: 400; }
  .slot:not(.filled) .name { color: var(--blue); font-weight: 500; font-style: italic; }
  .slot.filled { user-select: none; -webkit-user-select: none; }
  .slot.moving { background: var(--soft); outline: 2px solid var(--blue); outline-offset: 2px; }
  /* The drag handle: only on touch screens (a mouse drags the whole slot). touch-action: none is what stops the browser
     from scrolling while a finger holds it. */
  .grip { display: none; order: 3; flex: none; width: 34px; height: 44px; margin: -6px -8px -6px -6px; align-items: center; justify-content: center;
    touch-action: none; -webkit-touch-callout: none; cursor: grab; }
  .grip::before { content: ""; width: 12px; height: 18px; opacity: .5; background-image: radial-gradient(circle, currentColor 1.4px, transparent 1.9px); background-size: 6px 6px; }
  @media (hover: none), (pointer: coarse) { .grip { display: flex; } }
  .slot.dragging { opacity: .35; }
  .slot.drop-move, .slot.drop-swap { background: var(--soft); outline: 2px solid var(--blue); outline-offset: 2px; }
  .slot.drop-swap { outline-style: dashed; }
  .ghost { position: fixed; z-index: 9999; pointer-events: none; padding: 9px 14px; border-radius: 4px; max-width: 15rem; font: 600 16px/1.2 "HG Text", system-ui, sans-serif;
    color: var(--ink); background: var(--paper); box-shadow: 0 10px 26px rgba(0, 0, 0, .45); transform: translate(-50%, -120%) rotate(-2deg); }
  .moving-bar { display: flex; align-items: center; gap: 12px; justify-content: space-between; background: var(--soft); border-radius: 10px; padding: 8px 8px 8px 14px; margin-top: 12px; }

  .btns { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
  .btns > * { flex: 1 1 auto; }
  .btn { min-height: 48px; padding: 0 18px; border-radius: 24px; font-weight: 600; text-align: center; background: var(--blue); color: #fff; }
  .btn.sec { background: var(--soft); color: var(--ink); }
  .btn.bad { background: #f6d9d4; color: #8a1c0d; }
  .btn:disabled { opacity: .5; }
  .field { width: 100%; min-height: 48px; border-radius: 12px; border: 0; padding: 0 14px; background: var(--soft); font-size: 16px; }
  textarea.field { padding: 12px 14px; min-height: 8rem; resize: vertical; display: block; }
  .field::placeholder { color: inherit; opacity: .6; }
  .add { display: flex; gap: 8px; }
  .add .btn { flex: none; }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; margin: 12px 0; }
  .chip { min-height: 40px; padding: 0 14px; border-radius: 20px; background: var(--soft); font-size: 15px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; }
  .chip[aria-pressed="true"] { background: var(--ink); color: #fff; }
  .rowi { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 6px 0; }
  .rowi .t { flex: 1; overflow-wrap: anywhere; }
  .rowi b { font-weight: 600; }
  .rowi small { display: block; font-size: 14px; opacity: .7; }
  .rowi .link { padding: 0 4px; }
  .rowi .q { width: 7.5rem; flex: none; }

  /* A Bring! picture is a white line drawing on transparent: "ink" (set once it has been looked at) turns it black on paper.
     On the coloured discs it stays white. Any other picture is shown as it is. */
  .ic { position: relative; width: 28px; height: 28px; flex: none; display: grid; place-items: center; font-weight: 700; }
  .ic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; opacity: 0; }
  .ic img.seen { opacity: 1; }
  .ic img.ink { filter: brightness(0); }
  .disc { width: 46px; height: 46px; border-radius: 50%; background: var(--c, #5d6b7a); color: #fff; font-size: 20px; }
  .disc img { inset: 8px; width: 30px; height: 30px; }
  .disc img.ink { filter: none; }

  .ticket { --z: 10px; font-family: "HG Ticket", "Courier New", monospace; font-size: 17px; padding: 34px 18px 40px; border-radius: 0;
    -webkit-mask: conic-gradient(from 135deg at top, transparent, #000 1deg 89deg, transparent 90deg) top/calc(2 * var(--z)) 51% repeat-x,
      conic-gradient(from -45deg at bottom, transparent, #000 1deg 89deg, transparent 90deg) bottom/calc(2 * var(--z)) 51% repeat-x;
    mask: conic-gradient(from 135deg at top, transparent, #000 1deg 89deg, transparent 90deg) top/calc(2 * var(--z)) 51% repeat-x,
      conic-gradient(from -45deg at bottom, transparent, #000 1deg 89deg, transparent 90deg) bottom/calc(2 * var(--z)) 51% repeat-x; }
  .ticket h2 { font: 700 22px/1.2 "HG Ticket", "Courier New", monospace; text-align: center; }
  .lists { display: flex; justify-content: center; flex-wrap: wrap; gap: 4px; margin: 10px 0; }
  .lists button { min-height: 44px; padding: 0 7px; font-size: 15px; }
  .lists [aria-selected="true"] { background: var(--ink); color: var(--paper); }
  .ticket hr { border: 0; border-top: 2px dashed var(--ink); margin: 12px 0; }
  .aisle { font-size: 15px; margin-top: 10px; }
  .line { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 48px; position: relative; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .line .t { flex: 1; font-weight: 700; overflow-wrap: anywhere; }
  .line em { font-style: normal; font-size: 15px; text-align: right; max-width: 45%; overflow-wrap: anywhere; }
  .line.off .t, .line.off em, .line.off .ic { opacity: .5; }
  .line.off::after { content: ""; position: absolute; left: 36px; right: 0; top: 50%; height: 3px; background: var(--red); transform: rotate(-.7deg); border-radius: 3px; }
  .total { display: flex; justify-content: space-between; font-weight: 700; font-size: 20px; }
  .ticket .field, .ticket .btn { border-radius: 0; }
  .ticket .btn { background: var(--ink); color: var(--paper); }
  .ticket .plain { font-weight: 700; text-decoration: underline; text-underline-offset: 4px; min-height: 44px; }
  .ticket .add { margin-top: 12px; }
  .code { display: flex; height: 58px; gap: 2px; margin-top: 16px; }
  .code i { background: var(--ink); opacity: .16; }
  .code i.on { opacity: 1; }

  dialog { border: 0; padding: 0; margin: auto auto 0; width: 100%; max-width: 560px; max-height: 88dvh; border-radius: 22px 22px 0 0; overflow-y: auto; overscroll-behavior: contain;
    background: var(--paper); color: var(--ink); font: 16px/1.4 "HG Text", system-ui, sans-serif; }
  dialog::backdrop { background: rgba(0, 0, 0, .6); }
  .sheet { padding: 20px 18px max(20px, env(safe-area-inset-bottom)); }
  .sheet h2 { font: 400 27px/1.1 "HG Display", Georgia, serif; overflow-wrap: anywhere; }
  .sheet h3 { font-size: 17px; margin-top: 18px; }
  .sheet label { display: block; font-weight: 600; margin: 16px 0 6px; }
  .sheet ol { padding-left: 22px; margin: 8px 0 0; }
  .sheet li { margin: 6px 0; }
  .top { display: flex; justify-content: space-between; align-items: start; gap: 12px; margin-bottom: 14px; }
  .foot { position: sticky; bottom: 0; background: var(--paper); margin: 12px -18px -20px; padding: 10px 18px 20px; }
  .tick { width: 30px; height: 30px; border-radius: 50%; border: 2px solid currentColor; flex: none; display: grid; place-items: center; }
  [aria-pressed="true"] > .tick { background: var(--ink); border-color: var(--ink); }
  [aria-pressed="true"] > .tick::after { content: ""; width: 12px; height: 6px; border: solid var(--paper); border-width: 0 0 3px 3px; transform: rotate(-45deg) translate(1px, -1px); }
  .imgs { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 6px; margin-top: 10px; }
  .imgs button { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 2px; font-size: 14px; line-height: 1.15; text-align: center; border-radius: 10px; }
  .imgs button[aria-pressed="true"] { outline: 2px solid var(--blue); }
  .imgs .ic { width: 44px; height: 44px; }

  .toast { position: fixed; inset: auto auto max(24px, env(safe-area-inset-bottom)) 50%; transform: translateX(-50%); margin: 0; border: 0; width: max-content; max-width: min(92vw, 420px);
    align-items: center; gap: 10px; min-height: 48px; padding: 4px 8px 4px 16px; border-radius: 14px; background: #f2f4f5; color: #14181b; box-shadow: 0 8px 26px rgba(0, 0, 0, .45); font: 500 15px/1.3 "HG Text", system-ui, sans-serif; }
  .toast:popover-open { display: flex; }
  .toast button { font-weight: 700; min-height: 44px; padding: 0 10px; text-decoration: underline; text-underline-offset: 3px; }
  .toast.bad { background: #8a1c0d; color: #fff; }
`;
