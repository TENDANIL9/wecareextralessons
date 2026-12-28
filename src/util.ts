import { MAX_UPLOAD } from "../shared/programme.ts";

type Child = Node | string | null | false | undefined;

/** Builds an element. Text is always inserted as text, never as HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (v !== undefined && v !== false) el.setAttribute(k, String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ""));
  return el;
}

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const isFile = body instanceof Blob;
  const isForm = body instanceof FormData; // the browser sets its own content type
  const res = await fetch(`/api/${path}`, {
    method,
    headers: body === undefined || isForm ? {} : { "Content-Type": isFile ? body.type : "application/json" },
    body: body === undefined ? undefined : isFile || isForm ? body : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error ?? "Could not reach the site. Please try again.");
  return data as T;
}

export function download(blob: Blob, name: string) {
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Phone photos are large; shrink posters before uploading. */
export async function shrinkImage(file: File, max = 1600): Promise<Blob> {
  const img = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = h("canvas", { width: Math.round(img.width * scale), height: Math.round(img.height * scale) });
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvasJpeg(canvas);
}

export const canvasJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Could not create the image."))), "image/jpeg", 0.88),
  );

/** Checks a chosen document, shrinking photos so they fit the upload limit. */
export async function prepareUpload(file: File): Promise<Blob> {
  const small = file.type.startsWith("image/") ? await shrinkImage(file, 2000).catch(() => file) : file;
  if (small.size > MAX_UPLOAD) throw new Error("Files can be up to 4 MB. Take a photo of the document instead.");
  return small;
}
