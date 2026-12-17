import {
	type ReactNode,
	type PointerEvent as RPointerEvent,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { m } from "#/paraglide/messages";
import {
	type Camera,
	FONTS,
	type Frame,
	findFrame,
	imageUrl,
	type Selection,
	type TextLayer,
} from "./model";

export type Renderer = "canvas" | "dom";
type Point = { x: number; y: number };
type Gesture =
	| { kind: "pan"; sx: number; sy: number; cam: Camera }
	| { kind: "pinch"; d0: number; c0: Point; cam: Camera }
	| {
			kind: "move" | "resize";
			sx: number;
			sy: number;
			frame: string;
			layer?: string;
			ox: number;
			oy: number;
			ow: number;
			oh: number;
			moved: boolean;
			wasSelected: boolean;
	  };

const SHADOW = 8;

export const toWorld = (c: Camera, sx: number, sy: number): Point => ({
	x: (sx - c.x) / c.z,
	y: (sy - c.y) / c.z,
});

export function zoomAt(c: Camera, px: number, py: number, factor: number) {
	const z = Math.min(8, Math.max(0.05, c.z * factor));
	return { x: px - ((px - c.x) * z) / c.z, y: py - ((py - c.y) * z) / c.z, z };
}

/** Camera that fits a world-space box into the viewport. */
export function fitBox(box: { x: number; y: number; w: number; h: number }) {
	const vw = window.innerWidth;
	const vh = window.innerHeight - 160; // room for top bar + bottom toolbar
	const z = Math.min((vw * 0.85) / box.w, (vh * 0.85) / box.h, 2);
	return {
		x: vw / 2 - (box.x + box.w / 2) * z,
		y: 64 + vh / 2 - (box.y + box.h / 2) * z,
		z,
	};
}

type Patch = { x?: number; y?: number; w?: number; h?: number };
const patchItem = (
	frames: Frame[],
	frameId: string,
	layerId: string | undefined,
	p: Patch,
): Frame[] =>
	frames.map((f) =>
		f.id !== frameId
			? f
			: layerId
				? {
						...f,
						layers: f.layers.map((l) =>
							l.id === layerId ? { ...l, ...p } : l,
						),
					}
				: { ...f, ...p },
	);

export function Board(props: {
	renderer: Renderer;
	frames: Frame[];
	camera: Camera;
	setCamera: (fn: (c: Camera) => Camera) => void;
	sel: Selection;
	editing: string | null;
	onSelect: (s: Selection) => void;
	onEdit: (layerId: string) => void;
	onCheckpoint: () => void;
	onChange: (fn: (frames: Frame[]) => Frame[]) => void;
	onTextCommit: (frameId: string, layerId: string, text: string) => void;
	onDropFiles: (files: File[], at: Point) => void;
}) {
	const { renderer, frames, camera, setCamera, sel, editing } = props;
	const hostRef = useRef<HTMLDivElement>(null);
	const gesture = useRef<Gesture | null>(null);
	const pointers = useRef(new Map<number, Point>());

	useEffect(() => {
		const el = hostRef.current;
		if (!el) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const k = e.deltaMode === 1 ? 16 : 1;
			if (e.ctrlKey || e.metaKey)
				setCamera((c) =>
					zoomAt(c, e.clientX, e.clientY, Math.exp(-e.deltaY * k * 0.01)),
				);
			else
				setCamera((c) => ({
					...c,
					x: c.x - e.deltaX * k,
					y: c.y - e.deltaY * k,
				}));
		};
		el.addEventListener("wheel", onWheel, { passive: false });
		return () => el.removeEventListener("wheel", onWheel);
	}, [setCamera]);

	const startPinch = () => {
		const [a, b] = [...pointers.current.values()];
		gesture.current = {
			kind: "pinch",
			d0: Math.hypot(a.x - b.x, a.y - b.y) || 1,
			c0: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
			cam: camera,
		};
	};

	const startItemGesture = (
		e: RPointerEvent,
		kind: "move" | "resize",
		frameId: string,
		layerId?: string,
	) => {
		const f = findFrame(frames, frameId);
		const item = layerId ? f?.layers.find((l) => l.id === layerId) : f;
		if (!item) return;
		const oh =
			"h" in item
				? item.h
				: (hostRef.current?.querySelector<HTMLElement>(
						`[data-layer="${item.id}"]`,
					)?.offsetHeight ?? 0);
		gesture.current = {
			kind,
			sx: e.clientX,
			sy: e.clientY,
			frame: frameId,
			layer: layerId,
			ox: item.x,
			oy: item.y,
			ow: item.w,
			oh,
			moved: false,
			wasSelected: sel?.frame === frameId && sel?.layer === layerId,
		};
	};

	const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
		pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		if (pointers.current.size === 2) return startPinch();
		if (pointers.current.size > 2) return;
		const t = e.target as HTMLElement;
		if (t.closest("[data-editing]")) return;
		e.currentTarget.setPointerCapture(e.pointerId);
		const frameEl = t.closest<HTMLElement>("[data-frame]");
		if (e.button === 1 || !frameEl) {
			if (e.button === 0) props.onSelect(null);
			gesture.current = {
				kind: "pan",
				sx: e.clientX,
				sy: e.clientY,
				cam: camera,
			};
			return;
		}
		const frameId = frameEl.dataset.frame ?? "";
		const layerId = t.closest<HTMLElement>("[data-layer]")?.dataset.layer;
		startItemGesture(e, "move", frameId, layerId);
		props.onSelect({ frame: frameId, layer: layerId });
	};

	const onHandleDown = (e: RPointerEvent) => {
		if (!sel) return;
		e.stopPropagation();
		pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		hostRef.current?.setPointerCapture(e.pointerId);
		startItemGesture(e, "resize", sel.frame, sel.layer);
	};

	const onPointerMove = (e: RPointerEvent) => {
		if (!pointers.current.has(e.pointerId)) return;
		pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
		const g = gesture.current;
		if (!g) return;
		if (g.kind === "pinch") {
			const [a, b] = [...pointers.current.values()];
			const c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
			const z = Math.min(
				8,
				Math.max(0.05, (g.cam.z * Math.hypot(a.x - b.x, a.y - b.y)) / g.d0),
			);
			setCamera(() => ({
				x: c.x - ((g.c0.x - g.cam.x) * z) / g.cam.z,
				y: c.y - ((g.c0.y - g.cam.y) * z) / g.cam.z,
				z,
			}));
			return;
		}
		const dx = e.clientX - g.sx;
		const dy = e.clientY - g.sy;
		if (g.kind === "pan") {
			setCamera(() => ({ ...g.cam, x: g.cam.x + dx, y: g.cam.y + dy }));
			return;
		}
		if (!g.moved) {
			if (Math.hypot(dx, dy) < 4) return;
			g.moved = true;
			props.onCheckpoint();
		}
		const wx = dx / camera.z;
		const wy = dy / camera.z;
		let p: Patch;
		if (g.kind === "move") p = { x: g.ox + wx, y: g.oy + wy };
		else if (!g.layer)
			p = { w: Math.max(64, g.ow + wx), h: Math.max(64, g.oh + wy) };
		else if (g.oh && !isText(frames, g.frame, g.layer)) {
			const w = Math.max(16, g.ow + wx);
			p = { w, h: (w * g.oh) / g.ow };
		} else p = { w: Math.max(40, g.ow + wx) };
		props.onChange((fs) => patchItem(fs, g.frame, g.layer, p));
	};

	const onPointerUp = (e: RPointerEvent) => {
		pointers.current.delete(e.pointerId);
		const g = gesture.current;
		gesture.current = null;
		// Tap on an already-selected text layer = start typing (works for touch too).
		if (
			e.type === "pointerup" &&
			g?.kind === "move" &&
			!g.moved &&
			g.wasSelected &&
			g.layer &&
			isText(frames, g.frame, g.layer)
		)
			props.onEdit(g.layer);
	};

	const frameEls = frames.map((f) => (
		<FrameView
			key={f.id}
			f={f}
			renderer={renderer}
			editing={editing}
			onTextCommit={props.onTextCommit}
		/>
	));

	return (
		<div
			ref={hostRef}
			role="application"
			aria-label={m.board_label()}
			className="board fixed inset-0 touch-none overflow-clip select-none"
			style={{
				backgroundSize: `${24 * camera.z}px ${24 * camera.z}px`,
				backgroundPosition: `${camera.x}px ${camera.y}px`,
			}}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onDoubleClick={(e) => {
				const t = e.target as HTMLElement;
				const layer = t.closest<HTMLElement>("[data-layer]")?.dataset.layer;
				const frame = t.closest<HTMLElement>("[data-frame]")?.dataset.frame;
				if (frame && layer && isText(frames, frame, layer)) {
					props.onSelect({ frame, layer });
					props.onEdit(layer);
				}
			}}
			onDragOver={(e) => e.preventDefault()}
			onDrop={(e) => {
				e.preventDefault();
				const files = [...e.dataTransfer.files].filter((f) =>
					f.type.startsWith("image/"),
				);
				if (files.length)
					props.onDropFiles(files, toWorld(camera, e.clientX, e.clientY));
			}}
		>
			{renderer === "canvas" ? (
				<CanvasHost camera={camera} frames={frames}>
					{frameEls}
				</CanvasHost>
			) : (
				<div
					className="absolute top-0 left-0 origin-top-left"
					style={{
						transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})`,
					}}
				>
					{frameEls}
				</div>
			)}
			<Overlay
				frames={frames}
				camera={camera}
				sel={sel}
				editing={editing}
				onHandleDown={onHandleDown}
			/>
		</div>
	);
}

const isText = (frames: Frame[], frameId: string, layerId: string) =>
	findFrame(frames, frameId)?.layers.find((l) => l.id === layerId)?.kind ===
	"text";

/** HTML-in-Canvas host: frames are drawable children, painted with the camera transform. */
function CanvasHost({
	camera,
	frames,
	children,
}: {
	camera: Camera;
	frames: Frame[];
	children: ReactNode;
}) {
	const ref = useRef<HTMLCanvasElement>(null);
	const cam = useRef(camera);

	useEffect(() => {
		const c = ref.current;
		const ctx = c?.getContext("2d");
		if (!c || !ctx) return;
		const ink = getComputedStyle(c).getPropertyValue("--ink").trim() || "#000";
		const paint = () => {
			const { x, y, z } = cam.current;
			const k = c.width / (c.clientWidth || 1);
			ctx.setTransform(1, 0, 0, 1, 0, 0);
			ctx.clearRect(0, 0, c.width, c.height);
			ctx.setTransform(z * k, 0, 0, z * k, x * k, y * k);
			ctx.fillStyle = ink;
			for (const el of c.children) {
				if (!(el instanceof HTMLElement)) continue;
				const fx = Number(el.dataset.x);
				const fy = Number(el.dataset.y);
				ctx.fillRect(fx + SHADOW, fy + SHADOW, el.offsetWidth, el.offsetHeight);
				// The element image is already sized in canvas pixels (CSS size * k), so undo k here.
				ctx.save();
				ctx.translate(fx, fy);
				ctx.scale(1 / k, 1 / k);
				ctx.drawElementImage(el, 0, 0);
				ctx.restore();
			}
		};
		const ro = new ResizeObserver(([e]) => {
			const s = e.devicePixelContentBoxSize?.[0];
			c.width =
				s?.inlineSize ?? Math.round(e.contentRect.width * devicePixelRatio);
			c.height =
				s?.blockSize ?? Math.round(e.contentRect.height * devicePixelRatio);
			c.requestPaint?.();
		});
		ro.observe(c, { box: "device-pixel-content-box" });
		c.addEventListener("paint", paint);
		return () => {
			ro.disconnect();
			c.removeEventListener("paint", paint);
		};
	}, []);

	// Camera and frame position live outside the DOM layout, so no automatic paint fires for them.
	// biome-ignore lint/correctness/useExhaustiveDependencies: frames is the repaint trigger (moves only touch data-x/y)
	useEffect(() => {
		cam.current = camera;
		ref.current?.requestPaint?.();
	}, [camera, frames]);

	return (
		<canvas ref={ref} content="drawable" className="absolute inset-0 size-full">
			{children}
		</canvas>
	);
}

function FrameView({
	f,
	renderer,
	editing,
	onTextCommit,
}: {
	f: Frame;
	renderer: Renderer;
	editing: string | null;
	onTextCommit: (frameId: string, layerId: string, text: string) => void;
}) {
	const dom = renderer === "dom";
	return (
		<div
			data-frame={f.id}
			data-x={f.x}
			data-y={f.y}
			drawable={dom ? undefined : ""}
			style={{
				position: "absolute",
				left: dom ? f.x : 0,
				top: dom ? f.y : 0,
				width: f.w,
				height: f.h,
				background: f.bg,
				overflow: "clip", // not "hidden": a scroll container gets scrolled when a child takes focus
				boxShadow: dom ? `${SHADOW}px ${SHADOW}px 0 var(--ink)` : undefined,
			}}
		>
			{f.layers.map((l) =>
				l.kind === "image" ? (
					<img
						key={l.id}
						data-layer={l.id}
						src={imageUrl(l.img)}
						alt=""
						draggable={false}
						style={{
							position: "absolute",
							left: l.x,
							top: l.y,
							width: l.w,
							height: l.h,
							maxWidth: "none",
							cursor: "move",
						}}
					/>
				) : (
					<TextView
						key={l.id}
						l={l}
						editing={editing === l.id}
						onCommit={(text) => onTextCommit(f.id, l.id, text)}
					/>
				),
			)}
		</div>
	);
}

/** Raw typed text. innerText would bake in CSS text-transform (caps). */
const readText = (el: HTMLElement) =>
	[...el.childNodes]
		.map((n) =>
			n.nodeName === "BR"
				? "\n"
				: n.nodeName === "DIV"
					? `\n${n.textContent}`
					: n.textContent,
		)
		.join("");

function TextView({
	l,
	editing,
	onCommit,
}: {
	l: TextLayer;
	editing: boolean;
	onCommit: (text: string) => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const s = l.style;

	// React does not own the children: the user types into this node directly.
	useLayoutEffect(() => {
		if (ref.current && !editing) ref.current.textContent = l.text;
	}, [l.text, editing]);

	useEffect(() => {
		const el = ref.current;
		if (!editing || !el) return;
		el.focus({ preventScroll: true });
		const range = document.createRange();
		range.selectNodeContents(el);
		getSelection()?.removeAllRanges();
		getSelection()?.addRange(range);
	}, [editing]);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: handlers only act while contentEditable (a textbox)
		<div
			ref={ref}
			data-layer={l.id}
			data-editing={editing ? "" : undefined}
			contentEditable={editing ? "plaintext-only" : undefined}
			spellCheck={false}
			onBlur={(e) => editing && onCommit(readText(e.currentTarget))}
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				e.stopPropagation(); // Esc ends editing but keeps the layer selected
				e.currentTarget.blur();
			}}
			style={{
				position: "absolute",
				left: l.x,
				top: l.y,
				width: l.w,
				minHeight: "1.1em",
				fontFamily: FONTS[s.font],
				fontSize: s.size,
				lineHeight: 1.1,
				color: s.color,
				WebkitTextStroke: s.strokeWidth
					? `${s.strokeWidth * s.size}px ${s.stroke}`
					: undefined,
				paintOrder: "stroke fill",
				textTransform: s.caps ? "uppercase" : "none",
				textAlign: s.align,
				whiteSpace: "pre-wrap",
				overflowWrap: "break-word",
				userSelect: editing ? "text" : "none",
				cursor: editing ? "text" : "move",
				outline: "none",
			}}
		/>
	);
}

function Overlay({
	frames,
	camera,
	sel,
	editing,
	onHandleDown,
}: {
	frames: Frame[];
	camera: Camera;
	sel: Selection;
	editing: string | null;
	onHandleDown: (e: RPointerEvent) => void;
}) {
	const f = findFrame(frames, sel?.frame);
	const layer = f?.layers.find((l) => l.id === sel?.layer);
	const [textH, setTextH] = useState(0);

	useLayoutEffect(() => {
		if (layer?.kind !== "text") return;
		const el = document.querySelector<HTMLElement>(
			`[data-layer="${layer.id}"]`,
		);
		setTextH(el?.offsetHeight ?? 0);
	});

	if (!f) return null;
	const box = (b: { x: number; y: number; w: number; h: number }) => ({
		left: b.x * camera.z + camera.x,
		top: b.y * camera.z + camera.y,
		width: b.w * camera.z,
		height: b.h * camera.z,
	});
	const target = layer
		? {
				x: f.x + layer.x,
				y: f.y + layer.y,
				w: layer.w,
				h: layer.kind === "image" ? layer.h : textH,
			}
		: f;

	return (
		<div className="pointer-events-none absolute inset-0">
			{layer && <div className="sel-frame absolute" style={box(f)} />}
			{editing !== layer?.id && (
				<div className="sel-box absolute" style={box(target)}>
					<div
						className="sel-handle pointer-events-auto absolute"
						onPointerDown={onHandleDown}
					/>
				</div>
			)}
		</div>
	);
}
