/** Small pieces shared by the AI overview card and the AI tab page. */
import { Fragment, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { initial } from "../format.ts";
import type { AiSource } from "../../src/ai/answer.ts";

/** A cited site's icon, or its first letter when the icon cannot be loaded. */
export function AiFavicon({ source }: { source: AiSource }) {
	const [failed, setFailed] = useState(false);
	if (!failed && (source.icon || source.host)) {
		return (
			<img
				class="favicon ai-favicon"
				src={source.icon ?? `/api/favicon?host=${encodeURIComponent(source.host)}`}
				alt=""
				width="20"
				height="20"
				loading="lazy"
				decoding="async"
				referrerpolicy="no-referrer"
				onError={() => setFailed(true)}
			/>
		);
	}
	return (
		<span class="favicon favicon-letter ai-favicon" aria-hidden="true">
			{initial(source.site)}
		</span>
	);
}

const INLINE = /(`[^`\n]+`|\*\*[\s\S]+?\*\*|\*[^*\n]+?\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\[\d+\])/g;

/** Renders inline Markdown (**bold**, *italic*, `code`, [text](url)) and [n] source links. */
function inline(text: string, sources: readonly AiSource[], prefix: string): ComponentChildren {
	const byNumber = new Map(sources.map((source) => [source.n, source]));
	const parts = text.split(INLINE).filter((part) => part !== "");
	return parts.map((part, index) => {
		const key = `${prefix}-${index}`;
		if (part.length >= 3 && part.startsWith("`") && part.endsWith("`")) {
			return (
				<code key={key} class="md-inline-code">
					{part.slice(1, -1)}
				</code>
			);
		}
		if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
			return <strong key={key}>{inline(part.slice(2, -2), sources, key)}</strong>;
		}
		if (part.length > 2 && part.startsWith("*") && part.endsWith("*")) {
			return <em key={key}>{inline(part.slice(1, -1), sources, key)}</em>;
		}
		const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
		if (link) {
			return (
				<a key={key} class="ai-md-link" href={link[2]} target="_blank" rel="noopener noreferrer">
					{link[1]}
				</a>
			);
		}
		const cite = /^\[(\d+)\]$/.exec(part);
		if (cite) {
			const source = byNumber.get(Number(cite[1]));
			if (!source) return null;
			return (
				<a key={key} class="ai-cite" href={source.url} target="_blank" rel="noopener noreferrer" title={`${source.site} — ${source.title}`} aria-label={`${source.n}: ${source.title}`}>
					{source.n}
				</a>
			);
		}
		return <Fragment key={key}>{part}</Fragment>;
	});
}

/**
 * Answer text rendered as Markdown: fenced code blocks, headings, lists,
 * bold/italic/inline code, safe http(s) links, and [n] citation chips.
 * Everything becomes VDOM nodes, so model output cannot inject HTML.
 */
export function AiText({ text, sources }: { text: string; sources: readonly AiSource[] }) {
	const lines = text.replace(/\r\n?/g, "\n").split("\n");
	const out: ComponentChildren[] = [];
	let code: string[] | null = null;
	let language = "";

	const flushCode = (key: string) => {
		if (code === null) return;
		out.push(
			<code key={key} class="md-code-block" data-lang={language || undefined}>
				{code.join("\n")}
			</code>,
		);
		code = null;
		language = "";
	};

	lines.forEach((line, index) => {
		const fence = /^\s*```([\w+#.-]*)\s*$/.exec(line);
		if (fence) {
			if (code === null) {
				language = fence[1] ?? "";
				code = [];
			} else {
				flushCode(`code-${index}`);
			}
			return;
		}
		if (code !== null) {
			code.push(line);
			return;
		}
		if (index > 0) out.push(<br key={`br-${index}`} />);
		const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
		const bullet = /^\s{0,3}[-*+]\s+(.*)$/.exec(line);
		const numbered = /^\s{0,3}(\d+[.)])\s+(.*)$/.exec(line);
		if (heading) {
			out.push(
				<strong key={`h-${index}`} class="md-heading">
					{inline(heading[1]!, sources, `h-${index}`)}
				</strong>,
			);
		} else if (bullet) {
			out.push(
				<Fragment key={`b-${index}`}>
					<span class="md-bullet" aria-hidden="true">
						•
					</span>{" "}
					{inline(bullet[1]!, sources, `b-${index}`)}
				</Fragment>,
			);
		} else if (numbered) {
			out.push(
				<Fragment key={`n-${index}`}>
					<span class="md-bullet" aria-hidden="true">
						{numbered[1]}
					</span>{" "}
					{inline(numbered[2]!, sources, `n-${index}`)}
				</Fragment>,
			);
		} else {
			out.push(<Fragment key={`l-${index}`}>{inline(line, sources, `l-${index}`)}</Fragment>);
		}
	});
	flushCode("code-end");

	return <>{out}</>;
}

/** A small favicon + site chip, as Bing-style answers hang after a point. */
export function AiSourceChip({ source }: { source: AiSource }) {
	return (
		<a class="ai-source-chip" href={source.url} target="_blank" rel="noopener noreferrer" title={source.title}>
			<AiFavicon source={source} />
			<span>{source.site}</span>
		</a>
	);
}

/** A source card under the overview: site, then title. */
export function AiSourceCard({ source }: { source: AiSource }) {
	return (
		<a class="ai-source-card" href={source.url} target="_blank" rel="noopener noreferrer">
			<span class="ai-source-card-site">
				<AiFavicon source={source} />
				<span>{source.site}</span>
			</span>
			<span class="ai-source-card-title">{source.title}</span>
		</a>
	);
}
