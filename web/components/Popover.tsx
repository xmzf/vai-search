import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChild, ComponentChildren, RefObject } from "preact";

interface PopoverProps {
	/** What the popover is about, for assistive technology. */
	label: string;
	/** Renders the control that opens it; the control should spread `ref` onto its button. */
	trigger: (controls: { open: boolean; toggle: () => void; ref: RefObject<HTMLButtonElement | null> }) => ComponentChild;
	/** The panel's content; `close` shuts the panel and returns focus to the control. */
	children: (close: () => void) => ComponentChildren;
	align?: "left" | "right";
}

/** A small panel anchored under its control: a menu, a list of choices. */
export function Popover({ label, trigger, children, align = "right" }: PopoverProps) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);

	const close = () => {
		setOpen(false);
		button.current?.focus();
	};

	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.stopPropagation();
				close();
			}
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKeyDown);
		// Focus moves into the panel, so the keyboard reaches its controls at once.
		panel.current?.querySelector<HTMLElement>("input, button, [tabindex]")?.focus();
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKeyDown);
		};
	}, [open]);

	return (
		<div class="popover-root" ref={root}>
			{trigger({ open, toggle: () => setOpen((value) => !value), ref: button })}
			{open && (
				<div class={`popover popover-${align}`} role="dialog" aria-label={label} ref={panel}>
					{children(() => setOpen(false))}
				</div>
			)}
		</div>
	);
}
