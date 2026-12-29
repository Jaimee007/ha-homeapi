// The look of homeapi-card: one solid colour per screen, a ring, and round chips tinted with the colour of what they hold.
// It is the same in light and dark themes. The font is the theme's own.

export const STYLE = `
  :host { display: block; color-scheme: dark; scroll-margin-top: calc(var(--header-height, 56px) + env(safe-area-inset-top, 0px) + 8px); --fit: 1;
    --bg: #143c4a; --ac: #ffcf5a; --on: #1b1408; --soft: rgba(255, 255, 255, .12); --dim: rgba(255, 255, 255, .77); --bad: #ff6b57; --on-bad: #2a0905;
    --font: var(--ha-font-family-body, Roboto, system-ui, sans-serif); }
  :host([data-screen="compra"]) { --bg: #0c4a45; --ac: #8ff0d6; --on: #04201f; }
  :host([data-screen="platos"]) { --bg: #35276e; --ac: #bea0ff; --on: #170b33; }
  *, *::before, *::after { box-sizing: border-box; min-width: 0; }
  h1, h2, h3, p { margin: 0; }
  button, input, textarea { font: inherit; color: inherit; }
  button { background: none; border: 0; padding: 0; cursor: pointer; text-align: inherit; touch-action: manipulation; -webkit-tap-highlight-color: transparent; }
  button:disabled { cursor: default; }
  button:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .card { position: relative; background: var(--bg); color: #fff; border-radius: 28px; font: 16px/1.4 var(--font); }
  .in { max-width: 640px; margin: 0 auto; padding: 16px 12px 0; display: flex; flex-direction: column; gap: 14px; }
  .probe { position: absolute; visibility: hidden; font-size: 100px; line-height: 1; pointer-events: none; }
  .i { width: 22px; height: 22px; fill: currentColor; display: block; flex: none; }
  h1 { font-size: 23px; font-weight: 700; line-height: 1.1; letter-spacing: -.02em; text-align: center; text-wrap: balance; }
  h3 { font-size: 15px; font-weight: 600; margin-bottom: 9px; }
  .sub { text-align: center; font-size: 14px; color: var(--dim); margin-top: -11px; }
  .link { min-height: 44px; padding: 0 10px; font-weight: 700; color: var(--ac); }
  .hint { font-size: 14px; color: var(--dim); }
  .empty { padding: 18px 0; text-align: center; color: var(--dim); }
  .msg { padding: 10px 14px; border-radius: 16px; background: var(--bad); color: var(--on-bad); font-weight: 500; }

  .hero { display: flex; justify-content: center; align-items: center; gap: 34px; }
  .hero > div { display: grid; justify-items: center; }
  .ring { position: relative; width: 112px; height: 112px; }
  .ring svg { display: block; overflow: visible; fill: none; }
  .ring circle { fill: rgba(255, 255, 255, .09); stroke: rgba(255, 255, 255, .17); stroke-width: 4; }
  .ring .on { fill: none; stroke: var(--ac); stroke-width: 5; stroke-linecap: round; }
  .ring p { position: absolute; inset: 0 0 6px; display: grid; align-content: center; text-align: center; font-size: 14px; line-height: 1.1; }
  .ring b { font-size: 36px; letter-spacing: -.03em; line-height: 1; }
  .pill { display: flex; align-items: center; gap: 7px; min-height: 44px; padding: 0 16px 0 12px; margin-top: -22px; z-index: 1; border-radius: 22px; background: var(--ac); color: var(--on); font-weight: 700; white-space: nowrap; }
  .round { width: 46px; height: 46px; border-radius: 50%; background: var(--soft); display: grid; place-items: center; flex: none; }
  .round:disabled { opacity: .35; }

  .board { display: grid; gap: 5px; }
  .day { display: grid; grid-template-columns: 44px minmax(0, 1fr) minmax(0, 1fr); gap: 5px; align-items: stretch; }
  .heads { font-size: 14px; color: var(--dim); }
  .heads span { padding-left: 10px; }
  .date { width: 44px; height: 44px; align-self: center; border-radius: 50%; display: grid; place-content: center; justify-items: center; font-size: calc(13px * var(--fit)); font-weight: 500; line-height: 1.1; }
  .date b { font-size: calc(17px * var(--fit)); }
  .today .date { background: var(--ac); color: var(--on); }
  .past { opacity: .5; }
  .slot { display: flex; align-items: center; justify-content: center; min-height: 58px; border-radius: 29px; font-size: calc(14px * var(--fit)); line-height: 1.15; font-weight: 500; box-shadow: inset 0 0 0 2px rgba(255, 255, 255, .17); }
  .slot > .i { opacity: .65; }
  .slot.filled { justify-content: flex-start; gap: 7px; padding: 3px 11px 3px 5px; font-weight: 600; background: color-mix(in srgb, var(--c) 26%, transparent); box-shadow: none; user-select: none; -webkit-user-select: none; }
  .slot .name { flex: 1; hyphens: auto; hyphenate-limit-chars: 10 4 4; overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 4; overflow: hidden; }
  /* The picture is the drag handle for a finger (a mouse drags the whole slot). touch-action: none is what stops the
     browser from scrolling while it is held. */
  .grip { width: 34px; height: 50px; color: var(--c); touch-action: none; -webkit-touch-callout: none; cursor: grab; font-size: 18px; }
  .held .slot:not(.filled), .slot.moving, .slot.drop-move, .slot.drop-swap { outline: 2px solid var(--ac); outline-offset: -2px; }
  .slot.drop-swap { outline-style: dashed; }
  .slot.dragging { opacity: .35; }
  .ghost { position: fixed; z-index: 9999; pointer-events: none; padding: 12px 18px; border-radius: 24px; max-width: 15rem; font: 600 15px/1.2 var(--font);
    color: #14110a; background: var(--c); box-shadow: 0 12px 28px rgba(0, 0, 0, .5); transform: translate(-50%, -120%) rotate(-2deg); }
  .strip { display: flex; gap: 8px; overflow-x: auto; scrollbar-width: none; margin: 0 -12px; padding: 0 12px; }
  .idea { flex: none; display: flex; align-items: center; gap: 7px; min-height: 46px; border-radius: 23px; padding: 0 15px 0 11px; font-weight: 600; font-size: 14px; background: color-mix(in srgb, var(--c) 26%, transparent); }
  .idea .ic { color: var(--c); }
  .idea[aria-pressed="true"] { background: var(--c); color: #14110a; }
  .idea[aria-pressed="true"] .ic { color: inherit; }
  .bar { display: flex; align-items: center; gap: 12px; line-height: 1.25; }
  .bar span { flex: 1; }
  @media (max-width: 385px) {
    .slot.filled { gap: 4px; padding: 3px 7px 3px 4px; font-size: calc(13.5px * var(--fit)); letter-spacing: -.02em; }
    .grip { width: 31px; }
  }

  .in button { scroll-margin-bottom: 110px; }
  .btns { display: flex; flex-wrap: wrap; gap: 8px; }
  .btns > * { flex: 1 1 auto; }
  .sheet .btns { margin-top: 16px; }
  .btn { min-height: 46px; padding: 0 18px; border-radius: 23px; font-weight: 700; text-align: center; background: var(--ac); color: var(--on); }
  .btn.sec { background: var(--soft); color: inherit; }
  .btn.bad { background: var(--bad); color: var(--on-bad); }
  .btn:disabled { opacity: .5; }
  .field { width: 100%; min-height: 48px; border-radius: 24px; border: 0; padding: 0 18px; background: var(--soft); font-size: 16px; }
  textarea.field { padding: 14px 18px; min-height: 8rem; resize: vertical; display: block; }
  .field::placeholder { color: var(--dim); opacity: 1; }
  .add { display: flex; gap: 8px; }
  .add .btn { flex: none; }
  .chips { display: flex; flex-wrap: wrap; gap: 7px; margin: 12px 0; }
  .chip { min-height: 42px; padding: 0 15px; border-radius: 21px; background: var(--soft); font-size: 15px; font-weight: 500; display: inline-flex; align-items: center; gap: 6px; }
  .chip[aria-pressed="true"] { background: var(--ac); color: var(--on); }
  .rowi { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 60px; padding: 6px 0; }
  .rowi .t { flex: 1; overflow-wrap: anywhere; }
  .rowi b { font-weight: 600; }
  .rowi small { display: block; font-size: 14px; color: var(--dim); }
  .rowi .link { padding: 0 4px; }
  .rowi .q { width: 7.5rem; flex: none; }

  /* A Bring! picture is a white line drawing on transparent: "ink" (set once it has been looked at) paints it in the text
     colour. Any other picture is shown as it is. */
  .ic { position: relative; width: 28px; height: 28px; flex: none; display: grid; place-items: center; font-weight: 700; }
  .ic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; opacity: 0; }
  .ic img.seen { opacity: 1; }
  .ic.ink::before { content: ""; position: absolute; inset: 0; background: currentColor; -webkit-mask: var(--m) center/contain no-repeat; mask: var(--m) center/contain no-repeat; }
  .disc { width: 46px; height: 46px; border-radius: 50%; background: color-mix(in srgb, var(--c) 26%, transparent); color: var(--c); font-size: 20px; }
  .disc img { inset: 20%; width: 60%; height: 60%; }
  .disc.ink::before { inset: 20%; }

  .lists { display: grid; grid-template-columns: repeat(auto-fit, minmax(100px, 1fr)); gap: 6px; }
  .lists button { min-height: 44px; padding: 4px; border-radius: 22px; text-align: center; font-weight: 500; font-size: calc(15px * var(--fit)); background: var(--soft); }
  .lists [aria-selected="true"] { background: var(--ac); color: var(--on); font-weight: 700; }
  .items { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 12px 6px; }
  .line { display: grid; justify-items: center; align-content: start; gap: 5px; text-align: center; font-size: 14px; line-height: 1.15; font-weight: 600; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
  .line .disc { width: 68px; height: 68px; font-size: 26px; }
  .line .t { max-width: 100%; hyphens: auto; hyphenate-limit-chars: 10 4 4; overflow-wrap: anywhere; }
  .line small { display: block; font-size: 13px; font-weight: 400; color: var(--dim); }
  .line.off .disc { background: var(--c); color: #14110a; }
  .line.off .i { width: 32px; height: 32px; }
  .line.off .t { opacity: .7; }

  .nav { position: sticky; bottom: 0; z-index: 4; display: flex; justify-content: center; gap: 30px; margin: 0 -12px; padding: 10px 0 max(14px, env(safe-area-inset-bottom)); background: var(--bg); border-radius: 0 0 28px 28px; }
  .nav button { display: grid; justify-items: center; gap: 3px; min-width: 56px; font-size: 13px; font-weight: 600; }
  .nav .o { position: relative; display: grid; place-items: center; width: 50px; height: 50px; border-radius: 50%; background: color-mix(in srgb, var(--t) 26%, transparent); color: var(--t); }
  .nav button:nth-child(1) { --t: #ffcf5a; }
  .nav button:nth-child(2) { --t: #8ff0d6; }
  .nav button:nth-child(3) { --t: #bea0ff; }
  .nav [aria-selected="true"] .o { background: var(--t); color: #1b1408; }
  .num { position: absolute; top: -3px; right: -5px; min-width: 21px; height: 21px; padding: 0 5px; border-radius: 11px; background: var(--bad); color: var(--on-bad); display: grid; place-items: center; font-size: 13px; font-weight: 700; }

  dialog { border: 0; padding: 0; margin: auto auto 0; width: 100%; max-width: 560px; max-height: 88dvh; border-radius: 28px 28px 0 0; overflow-y: auto; overscroll-behavior: contain;
    background: var(--bg); color: #fff; font: 16px/1.4 var(--font); }
  dialog::backdrop { background: rgba(2, 6, 11, .6); }
  .sheet { padding: 20px 18px max(20px, env(safe-area-inset-bottom)); }
  .sheet h2 { font-size: 23px; font-weight: 700; line-height: 1.15; letter-spacing: -.02em; overflow-wrap: anywhere; }
  .sheet h3 { font-size: 17px; margin: 18px 0 0; }
  .sheet .hint { margin-top: 6px; }
  .sheet label { display: block; font-weight: 600; margin: 16px 0 6px; }
  .sheet ol { padding-left: 22px; margin: 8px 0 0; }
  .sheet li { margin: 6px 0; }
  .top { display: flex; justify-content: space-between; align-items: start; gap: 12px; margin-bottom: 14px; }
  .top .link { flex: none; padding: 0 16px; border-radius: 22px; background: var(--soft); color: inherit; }
  .foot { position: sticky; bottom: 0; background: var(--bg); margin: 12px -18px -20px; padding: 10px 18px 20px; }
  .tick { width: 30px; height: 30px; border-radius: 50%; border: 2px solid currentColor; flex: none; display: grid; place-items: center; }
  [aria-pressed="true"] > .tick { background: var(--ac); border-color: var(--ac); }
  [aria-pressed="true"] > .tick::after { content: ""; width: 12px; height: 6px; border: solid var(--on); border-width: 0 0 3px 3px; transform: rotate(-45deg) translate(1px, -1px); }
  .imgs { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 6px; margin-top: 10px; }
  .imgs button { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 2px; font-size: 14px; line-height: 1.15; text-align: center; border-radius: 16px; }
  .imgs button[aria-pressed="true"] { outline: 2px solid var(--ac); }
  .imgs .ic { width: 44px; height: 44px; }

  .toast { position: fixed; inset: auto auto calc(100px + env(safe-area-inset-bottom)) 50%; transform: translateX(-50%); margin: 0; border: 0; width: max-content; max-width: min(92vw, 420px);
    align-items: center; gap: 10px; min-height: 48px; padding: 2px 8px 2px 18px; border-radius: 24px; background: #f3f4f5; color: #15181c; box-shadow: 0 8px 26px rgba(0, 0, 0, .45); font: 500 15px/1.3 var(--font); }
  .toast:popover-open { display: flex; }
  .toast button { font-weight: 700; min-height: 44px; padding: 0 10px; }
  .toast.bad { background: var(--bad); color: var(--on-bad); }
`;
