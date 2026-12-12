window.__lsmApplyTheme = (t) => {
  const theme = t === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
};
try {
  window.__lsmApplyTheme(new URLSearchParams(location.search).get("theme"));
} catch {
  window.__lsmApplyTheme("dark");
}

window.$id = (id) => document.getElementById(id);
window.$el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
window.formatMb = (bytes) => (bytes ? `${(bytes / 1048576).toFixed(1)} МБ` : "0 МБ");
window.__lsmBindKeys = (onEsc, onEnter) =>
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return onEsc?.(e);
    if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) onEnter?.(e);
  });

const LOGOS = {
  camera:
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><rect x="3" y="5.5" width="12.5" height="13" rx="3" stroke="#fff" stroke-width="2"/><path d="M15.5 10.2L20.1 7.6C20.8 7.2 21.5 7.7 21.5 8.5V15.5C21.5 16.3 20.8 16.8 20.1 16.4L15.5 13.8" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  chat: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M4.5 6.75C4.5 5.23122 5.73122 4 7.25 4H16.75C18.2688 4 19.5 5.23122 19.5 6.75V13.75C19.5 15.2688 18.2688 16.5 16.75 16.5H10.6L6.65 19.65C6.14 20.06 5.4 19.69 5.4 19.04V16.43C4.85 15.96 4.5 15.26 4.5 14.48V6.75Z" fill="rgba(255,255,255,0.16)" stroke="#fff" stroke-width="1.75" stroke-linejoin="round"/><path d="M10.25 8.15L14.75 10.75L10.25 13.35V8.15Z" fill="#fff"/></svg>',
};

document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-logo]").forEach((el) => {
    const svg = LOGOS[el.getAttribute("data-logo")];
    if (svg) el.innerHTML = svg;
  });
});
