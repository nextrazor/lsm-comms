import { assert } from "./e2e.mjs";

export async function checkOverflow(page, label, outObj = null) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    innerWidth: window.innerWidth,
    theme: document.documentElement.dataset.theme || null,
  }));
  assert(
    metrics.scrollWidth <= Math.min(metrics.innerWidth, metrics.clientWidth) + 1,
    `Horizontal overflow on '${label}': scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}, clientWidth=${metrics.clientWidth}`,
  );
  if (outObj) outObj[label] = { pass: true, ...metrics };
  return metrics;
}

export function measureLayoutIssues(page, rootSelector, { isDesktop }) {
  return page.evaluate(
    ({ sel, desktop }) => {
      const root = document.querySelector(sel);
      if (!root) return { missingRoot: true, issues: [] };
      const issues = [];
      const rootRect = root.getBoundingClientRect();
      const labelOf = (el) =>
        el.getAttribute("data-testid") ||
        el.getAttribute("aria-label") ||
        el.closest("label")?.querySelector("span")?.textContent?.trim()?.slice(0, 45) ||
        el.getAttribute("placeholder")?.slice(0, 30) ||
        el.tagName;

      if (root.scrollWidth > root.clientWidth + 2) {
        issues.push({
          type: "horizontal_overflow",
          target: sel,
          detail: `scrollWidth=${root.scrollWidth} > clientWidth=${root.clientWidth}`,
        });
      }
      for (const sec of root.querySelectorAll("section, [data-ux-card]")) {
        const sr = sec.getBoundingClientRect();
        if (!sr.width || !sr.height) continue;
        const t = sec.querySelector("h3,h4")?.textContent?.trim()?.slice(0, 50) || "section";
        if (sec.scrollWidth > sec.clientWidth + 2)
          issues.push({
            type: "section_overflow",
            target: t,
            detail: `${sec.scrollWidth}>${sec.clientWidth}`,
          });
        if (sr.right > rootRect.right + 3)
          issues.push({
            type: "section_clipped_right",
            target: t,
            detail: `${Math.round(sr.right)}>${Math.round(rootRect.right)}`,
          });
      }

      const controls = [
        ...root.querySelectorAll(
          "input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea",
        ),
      ].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
      });

      for (const el of controls) {
        const r = el.getBoundingClientRect();
        const label = labelOf(el);
        if (
          desktop &&
          el.tagName === "INPUT" &&
          el.getAttribute("type") !== "number" &&
          r.width < 130
        ) {
          issues.push({
            type: "squashed_input",
            target: label,
            detail: `width=${Math.round(r.width)}px`,
          });
        }
        if (desktop && el.tagName === "SELECT" && r.width < 110) {
          issues.push({
            type: "squashed_select",
            target: label,
            detail: `width=${Math.round(r.width)}px`,
          });
        }
        const br = (el.closest("section") || root).getBoundingClientRect();
        if (r.right > br.right + 2)
          issues.push({
            type: "control_overflows_card",
            target: label,
            detail: `${Math.round(r.right)}>${Math.round(br.right)}`,
          });

        for (const other of controls) {
          if (other === el) continue;
          const or = other.getBoundingClientRect();
          const ox = Math.min(r.right, or.right) - Math.max(r.left, or.left);
          const oy = Math.min(r.bottom, or.bottom) - Math.max(r.top, or.top);
          if (ox > 2 && oy > 2)
            issues.push({
              type: "control_overlap",
              target: `${label} <-> ${labelOf(other)}`,
              detail: `${Math.round(ox)}x${Math.round(oy)}px`,
            });
        }
        const parent = el.parentElement;
        if (parent && getComputedStyle(parent).display.includes("flex")) {
          for (const sib of parent.children) {
            if (sib === el) continue;
            const sr = sib.getBoundingClientRect();
            if (!sr.width || !sr.height) continue;
            const ox = Math.min(r.right, sr.right) - Math.max(r.left, sr.left);
            const oy = Math.min(r.bottom, sr.bottom) - Math.max(r.top, sr.top);
            if (ox > 2 && oy > 2)
              issues.push({
                type: "sibling_overlap",
                target: label,
                detail: `${Math.round(ox)}x${Math.round(oy)}px`,
              });
          }
        }
      }

      const buttons = [
        ...root.querySelectorAll('button, [data-testid="admin-ai-dirty-badge"]'),
      ].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
      });
      for (let i = 0; i < buttons.length; i += 1) {
        for (let j = i + 1; j < buttons.length; j += 1) {
          const a = buttons[i];
          const b = buttons[j];
          if (a.contains(b) || b.contains(a)) continue;
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          const ox = Math.min(ar.right, br.right) - Math.max(ar.left, br.left);
          const oy = Math.min(ar.bottom, br.bottom) - Math.max(ar.top, br.top);
          if (ox > 2 && oy > 2) {
            issues.push({
              type: "button_or_badge_overlap",
              target: `${a.textContent?.trim()?.slice(0, 24)} <-> ${b.textContent?.trim()?.slice(0, 24)}`,
              detail: `${Math.round(ox)}x${Math.round(oy)}px`,
            });
          }
        }
      }

      for (const grid of root.querySelectorAll("div")) {
        const cs = getComputedStyle(grid);
        if (
          cs.display !== "grid" ||
          cs.gridTemplateColumns.split(" ").filter((x) => x && x !== "0px").length < 2
        )
          continue;
        const rows = [];
        for (const ch of grid.children) {
          const r = ch.getBoundingClientRect();
          const ctrl = ch.querySelector("input:not([type=checkbox]), select, textarea");
          if (!r.width || !r.height || !ctrl) continue;
          const cr = ctrl.getBoundingClientRect();
          if (!cr.width || !cr.height) continue;
          let row = rows.find((arr) => Math.abs(arr[0].boxTop - r.top) < 8);
          if (!row) {
            row = [];
            rows.push(row);
          }
          row.push({
            boxTop: r.top,
            ctrlTop: cr.top,
            label:
              ch.querySelector("span")?.textContent?.trim()?.slice(0, 40) ||
              ctrl.getAttribute("data-testid") ||
              ctrl.tagName,
          });
        }
        for (const row of rows) {
          if (row.length < 2) continue;
          const diff =
            Math.max(...row.map((x) => x.ctrlTop)) - Math.min(...row.map((x) => x.ctrlTop));
          if (diff > 5)
            issues.push({
              type: "misaligned_grid_row",
              target: row.map((x) => x.label).join(" | "),
              detail: `delta=${Math.round(diff)}px`,
            });
        }
      }
      return { missingRoot: false, issues };
    },
    { sel: rootSelector, desktop: isDesktop },
  );
}

export async function testTextEditStability(page, rootSelector, inputSelector, testValues, name) {
  const loc = page.locator(inputSelector).first();
  if ((await loc.count()) === 0 || !(await loc.isVisible()))
    return { name, skipped: true, shifts: [] };
  const snap = () =>
    loc.evaluate((inp, rSel) => {
      const root = document.querySelector(rSel);
      if (!root || !inp) return null;
      const sr = (inp.closest("section") || root).getBoundingClientRect();
      const ir = inp.getBoundingClientRect();
      const siblings = [...(inp.parentElement?.children || [])].map((c) => {
        const r = c.getBoundingClientRect();
        return { tag: c.tagName, x: Math.round(r.x), w: Math.round(r.width) };
      });
      return {
        rootScrollW: root.scrollWidth,
        rootClientW: root.clientWidth,
        secW: Math.round(sr.width),
        secH: Math.round(sr.height),
        inpX: Math.round(ir.x),
        inpW: Math.round(ir.width),
        siblings,
      };
    }, rootSelector);

  const original = await loc.inputValue();
  const base = await snap();
  const shifts = [];
  for (const val of testValues) {
    await loc.fill(val);
    await page.waitForTimeout(80);
    const after = await snap();
    if (!base || !after) continue;
    const diffs = [];
    if (Math.abs(after.inpW - base.inpW) > 3) diffs.push(`inpW ${base.inpW}->${after.inpW}`);
    if (Math.abs(after.inpX - base.inpX) > 3) diffs.push(`inpX ${base.inpX}->${after.inpX}`);
    if (Math.abs(after.secW - base.secW) > 3) diffs.push(`secW ${base.secW}->${after.secW}`);
    if (Math.abs(after.secH - base.secH) > 3) diffs.push(`secH ${base.secH}->${after.secH}`);
    if (after.rootScrollW > after.rootClientW + 2)
      diffs.push(`overflow ${after.rootScrollW}>${after.rootClientW}`);
    for (let i = 0; i < Math.min(base.siblings.length, after.siblings.length); i += 1) {
      if (
        Math.abs(after.siblings[i].w - base.siblings[i].w) > 3 ||
        Math.abs(after.siblings[i].x - base.siblings[i].x) > 3
      ) {
        diffs.push(`sib[${i}] shifted`);
      }
    }
    if (diffs.length) shifts.push({ value: val.slice(0, 40), diffs });
  }
  await loc.fill(original);
  await page.waitForTimeout(60);
  return { name, skipped: false, shifts };
}
