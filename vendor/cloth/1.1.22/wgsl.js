/** The shader text, fetched from this folder (the original loader also serves Node tests and a bundler). */
export const wgsl = async name => { const r = await fetch(new URL(name, import.meta.url)); if (!r.ok) throw new Error(name + ': ' + r.status); return r.text(); };
