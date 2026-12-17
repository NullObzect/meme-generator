export type TextStyle = {
	font: FontId;
	size: number;
	color: string;
	stroke: string;
	/** outline width as a fraction of font size */
	strokeWidth: number;
	caps: boolean;
	align: "left" | "center" | "right";
};
export type ImageLayer = {
	kind: "image";
	id: string;
	img: string;
	x: number;
	y: number;
	w: number;
	h: number;
};
export type TextLayer = {
	kind: "text";
	id: string;
	text: string;
	x: number;
	y: number;
	w: number;
	style: TextStyle;
};
export type Layer = ImageLayer | TextLayer;
export type Frame = {
	id: string;
	x: number;
	y: number;
	w: number;
	h: number;
	bg: string;
	layers: Layer[];
};
/** screen = world * z + (x, y) */
export type Camera = { x: number; y: number; z: number };
export type Board = { frames: Frame[]; camera: Camera };
export type Selection = { frame: string; layer?: string } | null;

export const FONTS = {
	anton: "Anton, Impact, sans-serif",
	impact: "Impact, Anton, sans-serif",
	arial: "Arial, Helvetica, sans-serif",
	comic: "'Comic Sans MS', 'Comic Neue', cursive",
	mono: "'Courier New', ui-monospace, monospace",
} as const;
export type FontId = keyof typeof FONTS;

export const uid = () => crypto.randomUUID().slice(0, 8);

export const textLayer = (
	text: string,
	frameW: number,
	y: number,
): TextLayer => {
	const size = Math.round(Math.min(140, Math.max(20, frameW / 10)));
	return {
		kind: "text",
		id: uid(),
		text,
		x: frameW * 0.04,
		y,
		w: frameW * 0.92,
		style: {
			font: "anton",
			size,
			color: "#ffffff",
			stroke: "#000000",
			strokeWidth: 0.12,
			caps: true,
			align: "center",
		},
	};
};

/** Classic image macro: base image (optional) + top and bottom text. */
export const memeFrame = (
	x: number,
	y: number,
	w: number,
	h: number,
	top: string,
	bottom: string,
	img?: string,
): Frame => {
	const t = textLayer(top, w, h * 0.03);
	const b = textLayer(bottom, w, 0);
	b.y = h - b.style.size * 1.25 - h * 0.03;
	return {
		id: uid(),
		x,
		y,
		w,
		h,
		bg: "#ffffff",
		layers: [
			...(img
				? [{ kind: "image", id: uid(), img, x: 0, y: 0, w, h } as const]
				: []),
			t,
			b,
		],
	};
};

export const findFrame = (frames: Frame[], id?: string) =>
	frames.find((f) => f.id === id);

// --- images: blobs live in IndexedDB, object URLs in memory ---

const urls = new Map<string, string>();
export const imageUrl = (id: string) => urls.get(id) ?? "";

export async function saveImage(blob: Blob) {
	const id = uid();
	await kv.set(`img:${id}`, blob);
	urls.set(id, URL.createObjectURL(blob));
	return id;
}

// --- persistence ---

const STORE = "kv";
function db() {
	return new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open("meme-generator", 1);
		req.onupgradeneeded = () => req.result.createObjectStore(STORE);
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}
async function run<T>(
	mode: IDBTransactionMode,
	fn: (s: IDBObjectStore) => IDBRequest<T>,
) {
	const d = await db();
	return new Promise<T>((resolve, reject) => {
		const req = fn(d.transaction(STORE, mode).objectStore(STORE));
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}
const kv = {
	get: <T>(key: string) => run<T | undefined>("readonly", (s) => s.get(key)),
	set: (key: string, value: unknown) =>
		run("readwrite", (s) => s.put(value, key)),
};

// ponytail: image blobs are never deleted; add GC on save if storage grows.
export async function loadBoard(): Promise<Board | undefined> {
	const board = await kv.get<Board>("board");
	if (!board) return;
	const ids = board.frames.flatMap((f) =>
		f.layers.flatMap((l) => (l.kind === "image" ? [l.img] : [])),
	);
	await Promise.all(
		ids.map(async (id) => {
			const blob = await kv.get<Blob>(`img:${id}`);
			if (blob) urls.set(id, URL.createObjectURL(blob));
		}),
	);
	return board;
}
export const saveBoard = (board: Board) => kv.set("board", board);
