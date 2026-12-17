import {
	AlignCenter,
	AlignLeft,
	AlignRight,
	CaseUpper,
	Copy,
	Download,
	ImagePlus,
	type LucideIcon,
	Maximize,
	Redo2,
	Square,
	Sticker,
	Trash2,
	Type,
	Undo2,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import LocaleSwitcher from "#/components/LocaleSwitcher";
import { cn } from "#/lib/utils";
import { m } from "#/paraglide/messages";
import { Board, fitBox, type Renderer, zoomAt } from "./Board";
import { downloadBlob, renderFramePng, supportsHtmlInCanvas } from "./export";
import {
	type Camera,
	FONTS,
	type FontId,
	type Frame,
	findFrame,
	loadBoard,
	memeFrame,
	type Selection,
	saveBoard,
	saveImage,
	type TextStyle,
	textLayer,
	uid,
} from "./model";

type Point = { x: number; y: number };

const FONT_LABELS: Record<FontId, string> = {
	anton: "Anton",
	impact: "Impact",
	arial: "Arial",
	comic: "Comic",
	mono: "Mono",
};

async function imageSize(file: Blob) {
	const b = await createImageBitmap(file);
	const size = { w: b.width, h: b.height };
	b.close();
	return size;
}

export function Editor() {
	const [renderer] = useState<Renderer>(() =>
		new URLSearchParams(location.search).get("renderer") === "dom" ||
		!supportsHtmlInCanvas()
			? "dom"
			: "canvas",
	);
	const [frames, setFrames] = useState<Frame[]>([]);
	const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, z: 1 });
	const [sel, setSel] = useState<Selection>(null);
	const [editing, setEditing] = useState<string | null>(null);
	const [hist, setHist] = useState<{ past: Frame[][]; future: Frame[][] }>({
		past: [],
		future: [],
	});
	const [loaded, setLoaded] = useState(false);
	const [toast, setToast] = useState<string | null>(null);
	const fileInput = useRef<HTMLInputElement>(null);
	const pickFor = useRef<"meme" | "sticker">("meme");

	useEffect(() => {
		loadBoard()
			.then((b) => {
				if (!b) return;
				setFrames(b.frames);
				setCamera(b.camera);
			})
			.catch(console.error)
			.finally(() => setLoaded(true));
	}, []);

	useEffect(() => {
		if (!loaded) return;
		const t = setTimeout(
			() => saveBoard({ frames, camera }).catch(console.error),
			400,
		);
		return () => clearTimeout(t);
	}, [frames, camera, loaded]);

	useEffect(() => {
		if (!toast) return;
		const t = setTimeout(() => setToast(null), 2500);
		return () => clearTimeout(t);
	}, [toast]);

	const selFrame = findFrame(frames, sel?.frame);
	const selLayer = selFrame?.layers.find((l) => l.id === sel?.layer);
	const selText = selLayer?.kind === "text" ? selLayer : undefined;
	const exportId =
		selFrame?.id ?? (frames.length === 1 ? frames[0].id : undefined);

	// --- history ---
	const checkpoint = () =>
		setHist((h) => ({ past: [...h.past.slice(-99), frames], future: [] }));
	const apply = (fn: (fs: Frame[]) => Frame[]) => {
		checkpoint();
		setFrames(fn);
	};
	const undo = () => {
		const prev = hist.past.at(-1);
		if (!prev) return;
		setHist({ past: hist.past.slice(0, -1), future: [frames, ...hist.future] });
		setFrames(prev);
		setEditing(null);
	};
	const redo = () => {
		const [next, ...rest] = hist.future;
		if (!next) return;
		setHist({ past: [...hist.past, frames], future: rest });
		setFrames(next);
		setEditing(null);
	};

	// --- content ---
	const run = (p: Promise<unknown>) =>
		p.catch((e) => {
			console.error(e);
			setToast(m.image_failed());
		});

	const nextSlot = () =>
		frames.length
			? { x: Math.max(...frames.map((f) => f.x + f.w)) + 120, y: frames[0].y }
			: { x: 0, y: 0 };

	const addFrame = (f: Frame, fit = true) => {
		apply((fs) => [...fs, f]);
		setSel({ frame: f.id });
		if (fit) setCamera(fitBox(f));
	};

	const newMeme = async (file: File, at?: Point) => {
		const img = await saveImage(file);
		const n = await imageSize(file);
		const s = Math.min(1, 1200 / Math.max(n.w, n.h));
		const w = Math.round(n.w * s);
		const h = Math.round(n.h * s);
		const pos = at ? { x: at.x - w / 2, y: at.y - h / 2 } : nextSlot();
		addFrame(
			memeFrame(pos.x, pos.y, w, h, m.top_text(), m.bottom_text(), img),
			!at,
		);
	};

	const blankMeme = () => {
		const p = nextSlot();
		addFrame(memeFrame(p.x, p.y, 800, 800, m.top_text(), m.bottom_text()));
	};

	const addSticker = async (file: File, frameId: string, at?: Point) => {
		const f = findFrame(frames, frameId);
		if (!f) return;
		const img = await saveImage(file);
		const n = await imageSize(file);
		const w = Math.min(n.w, f.w * 0.4);
		const h = (w * n.h) / n.w;
		const layer = {
			kind: "image" as const,
			id: uid(),
			img,
			x: at ? at.x - f.x - w / 2 : (f.w - w) / 2,
			y: at ? at.y - f.y - h / 2 : (f.h - h) / 2,
			w,
			h,
		};
		apply((fs) =>
			fs.map((fr) =>
				fr.id === frameId ? { ...fr, layers: [...fr.layers, layer] } : fr,
			),
		);
		setSel({ frame: frameId, layer: layer.id });
	};

	const addText = () => {
		if (!selFrame) return blankMeme();
		const t = textLayer(m.new_text(), selFrame.w, 0);
		t.y = selFrame.h / 2 - t.style.size * 0.55;
		apply((fs) =>
			fs.map((f) =>
				f.id === selFrame.id ? { ...f, layers: [...f.layers, t] } : f,
			),
		);
		setSel({ frame: selFrame.id, layer: t.id });
		setEditing(t.id);
	};

	const remove = () => {
		if (!sel) return;
		apply((fs) =>
			sel.layer
				? fs.map((f) =>
						f.id === sel.frame
							? { ...f, layers: f.layers.filter((l) => l.id !== sel.layer) }
							: f,
					)
				: fs.filter((f) => f.id !== sel.frame),
		);
		setSel(sel.layer ? { frame: sel.frame } : null);
	};

	const commitText = (frameId: string, layerId: string, text: string) => {
		setEditing(null);
		const l = findFrame(frames, frameId)?.layers.find((x) => x.id === layerId);
		if (l?.kind !== "text" || l.text === text) return;
		apply((fs) =>
			fs.map((f) =>
				f.id !== frameId
					? f
					: {
							...f,
							layers: text.trim()
								? f.layers.map((x) => (x.id === layerId ? { ...x, text } : x))
								: f.layers.filter((x) => x.id !== layerId),
						},
			),
		);
	};

	const styleText = (p: Partial<TextStyle>, commit = true) => {
		if (!sel || !selText) return;
		const fn = (fs: Frame[]) =>
			fs.map((f) =>
				f.id !== sel.frame
					? f
					: {
							...f,
							layers: f.layers.map((l) =>
								l.id === selText.id && l.kind === "text"
									? { ...l, style: { ...l.style, ...p } }
									: l,
							),
						},
			);
		if (commit) apply(fn);
		else setFrames(fn);
	};

	const pick = (kind: "meme" | "sticker") => {
		pickFor.current = kind;
		fileInput.current?.click();
	};

	const onDropFiles = (files: File[], at: Point) => {
		const hit = [...frames]
			.reverse()
			.find(
				(f) =>
					at.x >= f.x && at.x <= f.x + f.w && at.y >= f.y && at.y <= f.y + f.h,
			);
		run(hit ? addSticker(files[0], hit.id, at) : newMeme(files[0], at));
	};

	// --- export ---
	const frameEl = () =>
		exportId
			? document.querySelector<HTMLElement>(`[data-frame="${exportId}"]`)
			: null;
	const download = async () => {
		const el = frameEl();
		if (!el) return;
		try {
			downloadBlob(
				await renderFramePng(el, renderer === "canvas"),
				`meme-${exportId}.png`,
			);
		} catch (e) {
			console.error(e);
			setToast(m.export_failed());
		}
	};
	const copy = () => {
		const el = frameEl();
		if (!el) return;
		// Pass the promise straight in: Safari requires ClipboardItem inside the click.
		navigator.clipboard
			.write([
				new ClipboardItem({
					"image/png": renderFramePng(el, renderer === "canvas"),
				}),
			])
			.then(
				() => setToast(m.copied()),
				(e) => {
					console.error(e);
					setToast(m.copy_failed());
				},
			);
	};

	const fit = () => {
		if (selFrame) return setCamera(fitBox(selFrame));
		if (!frames.length) return;
		const x = Math.min(...frames.map((f) => f.x));
		const y = Math.min(...frames.map((f) => f.y));
		setCamera(
			fitBox({
				x,
				y,
				w: Math.max(...frames.map((f) => f.x + f.w)) - x,
				h: Math.max(...frames.map((f) => f.y + f.h)) - y,
			}),
		);
	};
	const zoom = (factor: number) =>
		setCamera((c) => zoomAt(c, innerWidth / 2, innerHeight / 2, factor));

	// --- global keys + paste ---
	const onPaste = useEffectEvent((e: ClipboardEvent) => {
		if (editing) return;
		const file = [...(e.clipboardData?.files ?? [])].find((f) =>
			f.type.startsWith("image/"),
		);
		if (!file) return;
		e.preventDefault();
		run(selFrame ? addSticker(file, selFrame.id) : newMeme(file));
	});
	const onKey = useEffectEvent((e: KeyboardEvent) => {
		const t = e.target as HTMLElement;
		if (editing || t.closest("input, select, textarea, [contenteditable]"))
			return;
		const mod = e.metaKey || e.ctrlKey;
		const key = e.key.toLowerCase();
		if (mod && key === "z") {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
		} else if (mod && key === "y") {
			e.preventDefault();
			redo();
		} else if ((key === "delete" || key === "backspace") && sel) {
			e.preventDefault();
			remove();
		} else if (key === "escape") setSel(null);
		else if (key === "enter" && selText) {
			e.preventDefault();
			setEditing(selText.id);
		}
	});
	useEffect(() => {
		const paste = (e: ClipboardEvent) => onPaste(e);
		const key = (e: KeyboardEvent) => onKey(e);
		window.addEventListener("paste", paste);
		window.addEventListener("keydown", key);
		return () => {
			window.removeEventListener("paste", paste);
			window.removeEventListener("keydown", key);
		};
	}, []);

	return (
		<main className="fixed inset-0 overflow-clip font-sans text-ink">
			{loaded && (
				<Board
					renderer={renderer}
					frames={frames}
					camera={camera}
					setCamera={setCamera}
					sel={sel}
					editing={editing}
					onSelect={setSel}
					onEdit={setEditing}
					onCheckpoint={checkpoint}
					onChange={setFrames}
					onTextCommit={commitText}
					onDropFiles={onDropFiles}
				/>
			)}

			<header className="pointer-events-none fixed inset-x-0 top-0 z-10 flex items-start justify-between gap-2 p-3">
				<div className="pointer-events-auto flex min-w-0 items-center gap-2">
					<h1 className="wordmark">
						Meme<span aria-hidden>✱</span>Gen
					</h1>
					<span
						className={cn(
							"badge hidden sm:inline-flex",
							renderer === "canvas" && "badge-pop",
						)}
						title={
							renderer === "canvas"
								? m.renderer_native_title()
								: m.renderer_fallback_title()
						}
					>
						{renderer === "canvas"
							? m.renderer_native()
							: m.renderer_fallback()}
					</span>
				</div>
				<div className="pointer-events-auto flex items-center gap-2">
					<div className="hidden items-center gap-2 sm:flex">
						<Tool
							icon={ZoomOut}
							label={m.zoom_out()}
							onClick={() => zoom(0.8)}
						/>
						<span className="badge min-w-16 justify-center tabular-nums">
							{Math.round(camera.z * 100)}%
						</span>
						<Tool
							icon={ZoomIn}
							label={m.zoom_in()}
							onClick={() => zoom(1.25)}
						/>
					</div>
					<Tool
						icon={Maximize}
						label={m.zoom_fit()}
						onClick={fit}
						disabled={!frames.length}
					/>
					<LocaleSwitcher />
				</div>
			</header>

			{loaded && !frames.length && (
				<div className="pointer-events-none fixed inset-0 z-[5] grid place-items-center p-6">
					<div className="panel pointer-events-auto w-full max-w-md p-6 text-center">
						<h2 className="display text-5xl sm:text-6xl">{m.empty_title()}</h2>
						<p className="mt-3">{m.empty_hint()}</p>
						<div className="mt-5 flex flex-wrap justify-center gap-3">
							<button
								type="button"
								className="tool tool-primary"
								onClick={() => pick("meme")}
							>
								<ImagePlus className="size-5" strokeWidth={2.5} aria-hidden />
								{m.upload_image()}
							</button>
							<button type="button" className="tool" onClick={blankMeme}>
								<Square className="size-5" strokeWidth={2.5} aria-hidden />
								{m.blank_meme()}
							</button>
						</div>
					</div>
				</div>
			)}

			<div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex flex-col items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
				{selText && (
					<div
						role="toolbar"
						aria-label={m.text_style_label()}
						className="panel pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 px-3 py-2"
					>
						<label className="field">
							<span>{m.font()}</span>
							<select
								value={selText.style.font}
								onChange={(e) => styleText({ font: e.target.value as FontId })}
							>
								{(Object.keys(FONTS) as FontId[]).map((f) => (
									<option key={f} value={f}>
										{FONT_LABELS[f]}
									</option>
								))}
							</select>
						</label>
						<label className="field">
							<span>{m.size()}</span>
							<input
								type="range"
								min={12}
								max={200}
								value={selText.style.size}
								onPointerDown={checkpoint}
								onChange={(e) => styleText({ size: +e.target.value }, false)}
							/>
						</label>
						<label className="field">
							<span>{m.fill()}</span>
							<input
								type="color"
								value={selText.style.color}
								onPointerDown={checkpoint}
								onChange={(e) => styleText({ color: e.target.value }, false)}
							/>
						</label>
						<label className="field">
							<span>{m.outline()}</span>
							<input
								type="color"
								value={selText.style.stroke}
								onPointerDown={checkpoint}
								onChange={(e) => styleText({ stroke: e.target.value }, false)}
							/>
							<input
								type="range"
								min={0}
								max={0.3}
								step={0.01}
								value={selText.style.strokeWidth}
								aria-label={m.outline()}
								onPointerDown={checkpoint}
								onChange={(e) =>
									styleText({ strokeWidth: +e.target.value }, false)
								}
							/>
						</label>
						<Tool
							icon={CaseUpper}
							label={m.caps()}
							pressed={selText.style.caps}
							onClick={() => styleText({ caps: !selText.style.caps })}
						/>
						{(
							[
								["left", AlignLeft, m.align_left()],
								["center", AlignCenter, m.align_center()],
								["right", AlignRight, m.align_right()],
							] as const
						).map(([align, icon, label]) => (
							<Tool
								key={align}
								icon={icon}
								label={label}
								pressed={selText.style.align === align}
								onClick={() => styleText({ align })}
							/>
						))}
					</div>
				)}
				<div
					role="toolbar"
					aria-label={m.tools_label()}
					className="pointer-events-auto flex max-w-full flex-wrap justify-center gap-2 pr-1 pb-1"
				>
					<Tool
						icon={ImagePlus}
						label={m.new_meme()}
						onClick={() => pick("meme")}
						showLabel
					/>
					<Tool icon={Square} label={m.blank_meme()} onClick={blankMeme} />
					<Tool icon={Type} label={m.add_text()} onClick={addText} showLabel />
					<Tool
						icon={Sticker}
						label={m.add_sticker()}
						onClick={() => pick("sticker")}
						disabled={!selFrame}
					/>
					<span className="sep" aria-hidden />
					<Tool
						icon={Undo2}
						label={m.undo()}
						onClick={undo}
						disabled={!hist.past.length}
					/>
					<Tool
						icon={Redo2}
						label={m.redo()}
						onClick={redo}
						disabled={!hist.future.length}
					/>
					<Tool
						icon={Trash2}
						label={m.delete()}
						onClick={remove}
						disabled={!sel}
					/>
					<span className="sep" aria-hidden />
					<Tool
						icon={Copy}
						label={m.copy()}
						onClick={copy}
						disabled={!exportId}
					/>
					<Tool
						icon={Download}
						label={m.download()}
						onClick={download}
						disabled={!exportId}
						primary
						showLabel
					/>
				</div>
			</div>

			<output aria-live="polite" className={cn("toast", toast && "toast-on")}>
				{toast}
			</output>
			<input
				ref={fileInput}
				type="file"
				accept="image/*"
				hidden
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = "";
					if (!file) return;
					run(
						pickFor.current === "sticker" && selFrame
							? addSticker(file, selFrame.id)
							: newMeme(file),
					);
				}}
			/>
		</main>
	);
}

function Tool({
	icon: Icon,
	label,
	onClick,
	disabled,
	pressed,
	primary,
	showLabel,
}: {
	icon: LucideIcon;
	label: string;
	onClick: () => void;
	disabled?: boolean;
	pressed?: boolean;
	primary?: boolean;
	showLabel?: boolean;
}) {
	return (
		<button
			type="button"
			className={cn("tool", primary && "tool-primary")}
			onClick={onClick}
			disabled={disabled}
			aria-pressed={pressed}
			aria-label={label}
			title={label}
		>
			<Icon className="size-5 shrink-0" strokeWidth={2.5} aria-hidden />
			{showLabel && <span className="hidden md:inline">{label}</span>}
		</button>
	);
}
