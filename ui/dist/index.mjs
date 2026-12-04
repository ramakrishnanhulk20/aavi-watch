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
// ../src/flags.ts
var g = [
	"added",
	"removed",
	"changedTypes",
	"changedCodes"
];
function _(e) {
	if (typeof e != "object" || !e || Array.isArray(e)) return !1;
	let t = e;
	return t.kind === "count-drop" || typeof t.oldHash != "string" || typeof t.newHash != "string" ? !1 : Array.isArray(t.changedCodes) ? g.some((e) => {
		let n = t[e];
		return Array.isArray(n) && n.length > 0;
	}) : t.oldHash !== t.newHash;
}
// src/flagView.ts
function v(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function y(e) {
	return typeof e == "number" && Number.isFinite(e);
}
function b(e) {
	return Array.isArray(e) && e.every((e) => typeof e == "string");
}
function x(e) {
	return e === "lead" || e === "unknown";
}
function S(e) {
	if (!v(e)) return null;
	let { count: t, before: n, after: r, beforeDay: i, afterDay: a } = e;
	return !x(t) || !y(n) || !y(r) || typeof i != "string" || typeof a != "string" ? null : {
		count: t,
		before: n,
		after: r,
		beforeDay: i,
		afterDay: a
	};
}
function C(e, t) {
	let n = [];
	for (let r of ["lead", "unknown"]) {
		let i = e[r];
		if (!v(i) || !y(i.previous) || !y(i.current)) return null;
		i.current < i.previous && n.push({
			count: r,
			before: i.previous,
			after: i.current,
			beforeDay: "",
			afterDay: t.slice(0, 10)
		});
	}
	return n;
}
function w(e, t) {
	if (Array.isArray(t.drops)) {
		let n = [];
		for (let e of t.drops) {
			let t = S(e);
			if (t === null) return null;
			n.push(t);
		}
		return {
			kind: "drop",
			key: e,
			drops: n
		};
	}
	if (typeof t.since != "string") return null;
	let n = C(t, t.since);
	return n === null ? null : {
		kind: "drop",
		key: e,
		drops: n
	};
}
var T = [
	["added", "Added"],
	["removed", "Removed"],
	["changedTypes", "Type changed"],
	["changedCodes", "Codes changed"]
];
function E(e, t) {
	if (typeof t.since != "string") return null;
	let n = [];
	for (let [e, r] of T) {
		let i = t[e];
		if (i !== void 0 || e !== "changedCodes") {
			if (!b(i)) return null;
			i.length > 0 && n.push({
				label: r,
				names: i
			});
		}
	}
	return {
		kind: "field",
		key: e,
		since: t.since,
		lists: n,
		namesChange: _(t)
	};
}
function D(e, t) {
	try {
		if (v(t)) {
			let n = t.kind === "count-drop" ? w(e, t) : t.kind === void 0 ? E(e, t) : null;
			if (n !== null) return n;
		}
	} catch {}
	return {
		kind: "unrecognized",
		key: e
	};
}
// src/FlagList.tsx
function O({ view: e }) {
	return /* @__PURE__ */ p("div", { children: [
		/* @__PURE__ */ p("span", {
			"data-part": "since",
			children: ["since ", e.since.slice(0, 10)]
		}),
		e.namesChange && e.lists.length === 0 ? /* @__PURE__ */ f("span", {
			"data-part": "no-detail",
			children: "fields changed, no detail recorded"
		}) : null,
		e.lists.map((e) => /* @__PURE__ */ p("section", {
			"data-label": e.label,
			children: [/* @__PURE__ */ f("h4", { children: e.label }), /* @__PURE__ */ f("ul", { children: e.names.map((e, t) => /* @__PURE__ */ f("li", {
				"data-part": "name",
				children: e
			}, `${e}-${t}`)) })]
		}, e.label))
	] });
}
function k({ part: e, day: t }) {
	return /* @__PURE__ */ f("span", {
		"data-part": e,
		children: t === "" ? "earlier day not recorded" : t
	});
}
function A({ view: e }) {
	return /* @__PURE__ */ f("ul", { children: e.drops.map((e, t) => /* @__PURE__ */ p("li", {
		"data-part": "drop",
		children: [
			/* @__PURE__ */ f("span", {
				"data-part": "count",
				children: e.count
			}),
			" fell from ",
			/* @__PURE__ */ f("span", {
				"data-part": "before",
				children: String(e.before)
			}),
			" on ",
			/* @__PURE__ */ f(k, {
				part: "beforeDay",
				day: e.beforeDay
			}),
			" to ",
			/* @__PURE__ */ f("span", {
				"data-part": "after",
				children: String(e.after)
			}),
			" on ",
			/* @__PURE__ */ f(k, {
				part: "afterDay",
				day: e.afterDay
			})
		]
	}, `${e.count}-${t}`)) });
}
function j({ flags: e, nameOf: t, busyId: o, onClear: s }) {
	let c = Object.keys(e).map((t) => D(t, e[t]));
	return /* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Flags" }), c.length === 0 ? /* @__PURE__ */ f(a, {
		title: "No flags",
		description: "No source has changed its published fields or dropped a count."
	}) : /* @__PURE__ */ f("ul", { children: c.map((e) => /* @__PURE__ */ p("li", {
		"data-kind": e.kind,
		"data-names-change": e.kind === "field" ? String(e.namesChange) : void 0,
		children: [
			/* @__PURE__ */ f("strong", {
				"data-part": "source",
				children: t(e.key)
			}),
			e.kind === "field" ? /* @__PURE__ */ f(O, { view: e }) : null,
			e.kind === "drop" ? /* @__PURE__ */ f(A, { view: e }) : null,
			e.kind === "unrecognized" ? /* @__PURE__ */ f("span", {
				"data-part": "unrecognized",
				children: "unrecognized flag"
			}) : null,
			/* @__PURE__ */ f(n, {
				onClick: () => s(e.key),
				disabled: o === e.key,
				children: "Clear"
			})
		]
	}, e.key)) })] });
}
// src/runView.ts
var M = "fix-end", N = [
	"request",
	"branch",
	"startedAt",
	"endedAt",
	"pullRequestUrl",
	"failureKind"
];
function P(e) {
	return typeof e == "object" && !!e && !Array.isArray(e);
}
function F(e) {
	return typeof e == "string" ? e : void 0;
}
function I(e) {
	try {
		if (P(e)) {
			if (e.kind === M) return {
				kind: "end",
				key: F(e.key) ?? "",
				runKind: M,
				endedAt: F(e.at) ?? ""
			};
			if (e.kind === void 0 && N.some((t) => typeof e[t] == "string")) return {
				kind: "pr",
				request: F(e.request),
				branch: F(e.branch),
				startedAt: F(e.startedAt),
				pullRequestUrl: F(e.pullRequestUrl),
				failureKind: F(e.failureKind)
			};
		}
	} catch {}
	return { kind: "other" };
}
// src/RunList.tsx
function L(e) {
	return e !== void 0 && /^https:\/\//i.test(e) ? e : null;
}
function R(e) {
	return e.slice(0, 16).replace("T", " ");
}
function z({ view: e }) {
	if (e.kind === "end") return /* @__PURE__ */ p(d, { children: [
		/* @__PURE__ */ f("strong", { children: "Run ended" }),
		` ${e.key}, ${e.runKind}`,
		e.endedAt ? `, ${R(e.endedAt)}` : ""
	] });
	if (e.kind === "pr") {
		let { request: t, branch: n, startedAt: r, pullRequestUrl: i, failureKind: a } = e, o = L(i);
		return /* @__PURE__ */ p(d, { children: [
			/* @__PURE__ */ f("strong", { children: t ?? "unknown request" }),
			n ? ` on ${n}` : "",
			r ? `, started ${R(r)}` : "",
			": ",
			o ? /* @__PURE__ */ f("a", {
				href: o,
				target: "_blank",
				rel: "noopener noreferrer",
				children: "pull request"
			}) : `failed${a ? `: ${a}` : ""}`
		] });
	}
	return /* @__PURE__ */ f("strong", { children: "unrecognized run record" });
}
function B({ runs: e }) {
	return /* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Agent runs" }), e.length === 0 ? /* @__PURE__ */ f(a, {
		title: "No agent runs",
		description: "No onboarding or fix run has been recorded."
	}) : /* @__PURE__ */ f("ul", { children: e.map((e, t) => {
		let n = I(e);
		return /* @__PURE__ */ f("li", {
			"data-kind": n.kind,
			children: /* @__PURE__ */ f(z, { view: n })
		}, `${t}`);
	}) })] });
}
// src/rules.ts
var V = 36e5;
function H(e, t, n = 36) {
	return t.getTime() - new Date(e).getTime() > n * V;
}
function U(e) {
	return e.auto_paused === !0;
}
// src/SourceTable.tsx
function W(e) {
	return /^https?:\/\//i.test(e) ? e : null;
}
function G(e) {
	return e === null ? "n/a" : `${(e * 100).toFixed(1)}%`;
}
function K(e) {
	return e.total > 0 ? (e.counts.unknown ?? 0) / e.total : 0;
}
function q({ points: e }) {
	if (e.length < 2) return /* @__PURE__ */ f("span", {
		className: "text-muted",
		children: e.length === 1 ? "1 day" : "no data"
	});
	let t = e.map(K), n = Math.max(...t, 1e-4), r = 90 / (e.length - 1), i = t.map((e, t) => `${(t * r).toFixed(1)},${(24 - e / n * 22 - 1).toFixed(1)}`).join(" "), a = t[0] ?? 0, o = t[t.length - 1] ?? 0, s = `Unknown share over ${e.length} days: ${G(a)} to ${G(o)}`;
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
				G(a),
				" to ",
				G(o)
			]
		})]
	});
}
function J({ row: e }) {
	return e.state === "ok" ? /* @__PURE__ */ f(t, { children: "ok" }) : e.state === "failed" ? /* @__PURE__ */ f(t, { children: `failed: ${e.failure ?? "unknown"}` }) : /* @__PURE__ */ f(t, { children: "no data" });
}
function Y({ counts: e }) {
	let t = Object.entries(e);
	return t.length === 0 ? /* @__PURE__ */ f("span", {
		className: "text-muted",
		children: "none"
	}) : /* @__PURE__ */ f("span", { children: t.map(([e, t]) => `${e} ${t}`).join(", ") });
}
function X({ sources: e }) {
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
			let t = W(e.publisherPage);
			return /* @__PURE__ */ p("tr", { children: [
				/* @__PURE__ */ f("td", { children: t ? /* @__PURE__ */ f("a", {
					href: t,
					target: "_blank",
					rel: "noopener noreferrer",
					children: e.name
				}) : e.name }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(J, { row: e }) }),
				/* @__PURE__ */ f("td", { children: e.takenAt ? e.takenAt.slice(0, 10) : "never" }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(Y, { counts: e.counts }) }),
				/* @__PURE__ */ f("td", { children: G(e.unknownShare) }),
				/* @__PURE__ */ f("td", { children: /* @__PURE__ */ f(q, { points: e.trend }) })
			] }, e.key);
		}) })]
	});
}
// src/index.tsx
var Z = "/api/apps/aavi-watch";
function Q(e) {
	let t = null;
	for (let { takenAt: n } of e) n !== null && (t === null || n > t) && (t = n);
	return t;
}
function $() {
	let t = e(), [n, g] = u(null), [_, v] = u(!1), [y, b] = u(null), x = c(async () => {
		try {
			let [e, n, r, i] = await Promise.all([
				t.get(`${Z}/summary`),
				t.get(`${Z}/flags`),
				t.get(`${Z}/runs`),
				t.get(`${Z}/job`)
			]);
			g({
				sources: e.sources,
				flags: n.flags,
				runs: r.runs,
				job: i
			}), v(!1);
		} catch {
			v(!0);
		}
	}, [t]);
	l(() => {
		x();
	}, [x]);
	let S = c(async () => {
		b("resume");
		try {
			await t.post(`${Z}/resume`, {});
		} catch {}
		b(null), await x();
	}, [t, x]), C = c(async (e) => {
		b(e);
		try {
			await t.post(`${Z}/clear-flag`, { key: e });
		} catch {}
		b(null), await x();
	}, [t, x]);
	if (_ && n === null) return /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ f(o, {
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
	let w = Q(n.sources), T = w !== null && H(w, /* @__PURE__ */ new Date()), E = n.job !== null && U(n.job);
	return /* @__PURE__ */ p(d, { children: [/* @__PURE__ */ f(o, {
		title: "Aavi Watch",
		subtitle: "Daily lead service line census"
	}), /* @__PURE__ */ p("div", {
		className: "px-6 pb-8 overflow-y-auto flex-1 min-h-0",
		children: [
			T && w !== null ? /* @__PURE__ */ f(m, { newestTakenAt: w }) : null,
			E && n.job !== null ? /* @__PURE__ */ f(h, {
				job: n.job,
				busy: y === "resume",
				onResume: () => void S()
			}) : null,
			/* @__PURE__ */ p(r, { children: [/* @__PURE__ */ f(i, { children: "Sources" }), n.sources.length === 0 ? /* @__PURE__ */ f(a, {
				title: "No sources",
				description: "The census has not written a source list yet."
			}) : /* @__PURE__ */ f(X, { sources: n.sources })] }),
			/* @__PURE__ */ f(j, {
				flags: n.flags,
				nameOf: (e) => n.sources.find((t) => t.key === e)?.name ?? e,
				busyId: y,
				onClear: (e) => void C(e)
			}),
			/* @__PURE__ */ f(B, { runs: n.runs })
		]
	})] });
}
export { $ as default };
