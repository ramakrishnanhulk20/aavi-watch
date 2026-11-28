import { useAppApi as e } from "@kirocrew/app-sdk";
import { Badge as t, Btn as n, Card as r, CardTitle as i, EmptyState as a, PageHeader as o, Skeleton as s } from "@kirocrew/app-sdk/ui";
import { useCallback as c, useEffect as l, useState as u } from "react";
import { Fragment as d, jsx as f, jsxs as p } from "react/jsx-runtime";
// src/Banners.tsx
function m({ newestTakenAt: e }) {
	return /* @__PURE__ */ p(r, { children: [
		/* @__PURE__ */ f("strong", { children: "Source stale." }),
		" The newest census line is from ",
		e.slice(0, 10),
		", more than 36 hours ago."
	] });
}
function h({ job: e, busy: t, onResume: i }) {
	return /* @__PURE__ */ p(r, { children: [
		/* @__PURE__ */ f("strong", { children: "Job paused." }),
		" The daily census is paused",
		e.consecutive_failures === null ? "" : ` after ${e.consecutive_failures} failed runs`,
		".",
		e.last_error ? ` Last error: ${e.last_error}` : "",
		" ",
		/* @__PURE__ */ f(n, {
			onClick: i,
			disabled: t,
			children: "Resume"
		})
	] });
}
// src/FlagList.tsx
function g(e, t) {
	return t.length > 0 ? `${e}: ${t.join(", ")}. ` : "";
}
function _({ flags: e, nameOf: t, busyId: o, onClear: s }) {
	let c = Object.keys(e);
	return /* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Field changes" }), c.length === 0 ? /* @__PURE__ */ f(a, {
		title: "No field changes",
		description: "No source has changed its published fields."
	}) : /* @__PURE__ */ f("ul", { children: c.map((r) => {
		let { since: i, added: a, removed: c, changedTypes: l } = e[r];
		return /* @__PURE__ */ p("li", { children: [
			/* @__PURE__ */ f("strong", { children: t(r) }),
			" since ",
			i.slice(0, 10),
			". ",
			g("Added", a),
			g("Removed", c),
			g("Type changed", l),
			/* @__PURE__ */ f(n, {
				onClick: () => s(r),
				disabled: o === r,
				children: "Clear"
			})
		] }, r);
	}) })] });
}
// src/RunList.tsx
function v(e) {
	return e !== void 0 && /^https:\/\//i.test(e) ? e : null;
}
function y({ runs: e }) {
	return /* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Agent runs" }), e.length === 0 ? /* @__PURE__ */ f(a, {
		title: "No agent runs",
		description: "No onboarding or fix run has been recorded."
	}) : /* @__PURE__ */ f("ul", { children: e.map((e, t) => {
		let { request: n, branch: r, startedAt: i, pullRequestUrl: a, failureKind: o } = e, s = v(a);
		return /* @__PURE__ */ p("li", { children: [
			/* @__PURE__ */ f("strong", { children: n ?? "unknown request" }),
			r ? ` on ${r}` : "",
			i ? `, started ${i.slice(0, 16).replace("T", " ")}` : "",
			": ",
			s ? /* @__PURE__ */ f("a", {
				href: s,
				target: "_blank",
				rel: "noopener noreferrer",
				children: "pull request"
			}) : `failed${o ? `: ${o}` : ""}`
		] }, `${i ?? ""}-${t}`);
	}) })] });
}
// src/rules.ts
var b = 36e5;
function x(e, t, n = 36) {
	return t.getTime() - new Date(e).getTime() > n * b;
}
function S(e) {
	return e.auto_paused === !0;
}
// src/SourceTable.tsx
function C(e) {
	return /^https?:\/\//i.test(e) ? e : null;
}
function w(e) {
	return e === null ? "n/a" : `${(e * 100).toFixed(1)}%`;
}
function T(e) {
	return e.total > 0 ? (e.counts.unknown ?? 0) / e.total : 0;
}
function E({ points: e }) {
	if (e.length < 2) return /* @__PURE__ */ f("span", {
		className: "text-muted",
		children: e.length === 1 ? "1 day" : "no data"
	});
	let t = e.map(T), n = Math.max(...t, 1e-4), r = 90 / (e.length - 1), i = t.map((e, t) => `${(t * r).toFixed(1)},${(24 - e / n * 22 - 1).toFixed(1)}`).join(" "), a = t[0] ?? 0, o = t[t.length - 1] ?? 0, s = `Unknown share over ${e.length} days: ${w(a)} to ${w(o)}`;
	return /* @__PURE__ */ p("span", {
		title: s,
		children: [/* @__PURE__ */ f("svg", {
			width: 90,
			height: 24,
			role: "img",
			"aria-label": s,
			children: /* @__PURE__ */ f("polyline", {
				points: i,
				fill: "none",
				stroke: "currentColor",
				strokeWidth: "1.5"
			})
		}), /* @__PURE__ */ p("span", {
			className: "text-muted",
			children: [
				" ",
				w(a),
				" to ",
				w(o)
			]
		})]
	});
}
function D({ row: e }) {
	return e.state === "ok" ? /* @__PURE__ */ f(t, { children: "ok" }) : e.state === "failed" ? /* @__PURE__ */ f(t, { children: `failed: ${e.failure ?? "unknown"}` }) : /* @__PURE__ */ f(t, { children: "no data" });
}
function O({ counts: e }) {
	let t = Object.entries(e);
	return t.length === 0 ? /* @__PURE__ */ f("span", {
		className: "text-muted",
		children: "none"
	}) : /* @__PURE__ */ f("span", { children: t.map(([e, t]) => `${e} ${t}`).join(", ") });
}
function k({ sources: e }) {
	return /* @__PURE__ */ p("table", {
		className: "w-full text-sm",
		children: [/* @__PURE__ */ f("thead", { children: /* @__PURE__ */ p("tr", {
			className: "text-left",
			children: [
				/* @__PURE__ */ f("th", { children: "Source" }),
				/* @__PURE__ */ f("th", { children: "State" }),
				/* @__PURE__ */ f("th", { children: "Last census" }),
				/* @__PURE__ */ f("th", { children: "Counts by class" }),
				/* @__PURE__ */ f("th", { children: "Unknown share" }),
				/* @__PURE__ */ f("th", { children: "Trend (30 days)" })
			]
		}) }), /* @__PURE__ */ f("tbody", { children: e.map((e) => {
			let t = C(e.publisherPage);
			return /* @__PURE__ */ p("tr", { children: [
				/* @__PURE__ */ f("td", { children: t ? /* @__PURE__ */ f("a", {
					href: t,
					target: "_blank",
					rel: "noopener noreferrer",
					children: e.name
				}) : e.name }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(D, { row: e }) }),
				/* @__PURE__ */ f("td", { children: e.takenAt ? e.takenAt.slice(0, 10) : "never" }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(O, { counts: e.counts }) }),
				/* @__PURE__ */ f("td", { children: w(e.unknownShare) }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(E, { points: e.trend }) })
			] }, e.key);
		}) })]
	});
}
// src/index.tsx
var A = "/api/apps/aavi-watch";
function j(e) {
	let t = null;
	for (let { takenAt: n } of e) n !== null && (t === null || n > t) && (t = n);
	return t;
}
function M() {
	let t = e(), [n, g] = u(null), [v, b] = u(!1), [C, w] = u(null), T = c(async () => {
		try {
			let [e, n, r, i] = await Promise.all([
				t.get(`${A}/summary`),
				t.get(`${A}/flags`),
				t.get(`${A}/runs`),
				t.get(`${A}/job`)
			]);
			g({
				sources: e.sources,
				flags: n.flags,
				runs: r.runs,
				job: i
			}), b(!1);
		} catch {
			b(!0);
		}
	}, [t]);
	l(() => {
		T();
	}, [T]);
	let E = c(async () => {
		w("resume");
		try {
			await t.post(`${A}/resume`, {});
		} catch {}
		w(null), await T();
	}, [t, T]), D = c(async (e) => {
		w(e);
		try {
			await t.post(`${A}/clear-flag`, { key: e });
		} catch {}
		w(null), await T();
	}, [t, T]);
	if (v && n === null) return /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ f(o, {
		title: "Aavi Watch",
		subtitle: "Daily lead service line census"
	}), /* @__PURE__ */ f(a, {
		title: "Could not load",
		description: "The dashboard routes did not answer."
	})] });
	if (n === null) return /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ f(o, {
		title: "Aavi Watch",
		subtitle: "Daily lead service line census"
	}), /* @__PURE__ */ f(s, { className: "h-40" })] });
	let O = j(n.sources), M = O !== null && x(O, /* @__PURE__ */ new Date()), N = n.job !== null && S(n.job);
	return /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ f(o, {
		title: "Aavi Watch",
		subtitle: "Daily lead service line census"
	}), /* @__PURE__ */ p("div", {
		className: "px-6 pb-8 overflow-y-auto flex-1 min-h-0",
		children: [
			M && O !== null ? /* @__PURE__ */ f(m, { newestTakenAt: O }) : null,
			N && n.job !== null ? /* @__PURE__ */ f(h, {
				job: n.job,
				busy: C === "resume",
				onResume: () => void E()
			}) : null,
			/* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Sources" }), n.sources.length === 0 ? /* @__PURE__ */ f(a, {
				title: "No sources",
				description: "The census has not written a source list yet."
			}) : /* @__PURE__ */ f(k, { sources: n.sources })] }),
			/* @__PURE__ */ f(_, {
				flags: n.flags,
				nameOf: (e) => n.sources.find((t) => t.key === e)?.name ?? e,
				busyId: C,
				onClear: (e) => void D(e)
			}),
			/* @__PURE__ */ f(y, { runs: n.runs })
		]
	})] });
}
export { M as default };
