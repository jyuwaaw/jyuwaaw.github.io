// The single-file edition supplies the same two functions using embedded data.
export const artwork = (id, thumb = false) => '/juben/' + (thumb ? 'thumbs/' : '') + id + '.webp';

export async function readBook(id, signal) {
  const response = await fetch('/juben/data/' + id + '.json', {signal});
  if (!response.ok) throw new Error('Book unavailable');
  return response.json();
}
