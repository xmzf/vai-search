import { ICONS, ICON_VIEWBOX, type IconName } from "../icons.ts";

interface IconProps {
	name: IconName;
	size?: number;
	className?: string;
}

/** An outline icon, drawn in the color of the text around it. */
export function Icon({ name, size = 24, className }: IconProps) {
	return (
		<svg class={className ? `icon ${className}` : "icon"} viewBox={ICON_VIEWBOX} width={size} height={size} aria-hidden="true" focusable="false">
			{ICONS[name].map((outline) => (
				<path d={outline} fill="currentColor" />
			))}
		</svg>
	);
}

/** Four-point glints shared by the AI controls and answer headings. */
export function AiIcon() {
	return <span class="ai-icon" aria-hidden="true" />;
}
