/**
 * The same request with a second key when the first account has no prepaid
 * balance left (402). Used where there is no other provider to fail over to:
 * embeddings, whose vectors only match the model that made them.
 */
export function backupKeyFetch(
  backupKey: string,
  transport?: typeof fetch,
): typeof fetch {
  return async (input, init) => {
    const request = transport ?? fetch;
    const response = await request(input, init);
    if (response.status !== 402) return response;
    const headers = new Headers(init?.headers);
    headers.set('authorization', `Bearer ${backupKey}`);
    return request(input, { ...init, headers });
  };
}
