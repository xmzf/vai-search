/** Small pieces shared by the AI overview card and the AI tab page. */
import { Fragment } from "preact";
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

/** Answer text with [n] markers turned into links to the cited source. */
export function AiText({ text, sources }: { text: string; sources: readonly AiSource[] }) {
	const byNumber = new Map(sources.map((source) => [source.n, source]));
	const parts = text.split(/(\[\d+\])/g).filter((part) => part !== "");
	return (
		<>
			{parts.map((part, index) => {
				const match = /^\[(\d+)\]$/.exec(part);
				if (!match) return <Fragment key={index}>{part}</Fragment>;
				const source = byNumber.get(Number(match[1]));
				if (!source) return null;
				return (
					<a
						key={index}
						class="ai-cite"
						href={source.url}
						target="_blank"
						rel="noopener noreferrer"
						title={`${source.site} — ${source.title}`}
						aria-label={`${source.n}: ${source.title}`}
					>
						{source.n}
					</a>
				);
			})}
		</>
	);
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
