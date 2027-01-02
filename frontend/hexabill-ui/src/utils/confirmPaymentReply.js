/**
 * A payment can be saved while its reply arrives empty or unreadable (seen live through the web relay, which
 * made the screen say "unconfirmed" for money already booked). In that case ask the server, by the payment's
 * key, what it saved. A readable reply (success or refusal) is passed through untouched.
 * @param {any} reply the response body of the POST
 * @param {() => Promise<any>} lookup GET by idempotency key: { success, data: saved response or null }
 */
export async function confirmPaymentReply (reply, lookup) {
  if (reply && typeof reply === 'object' && typeof reply.success === 'boolean') return reply
  try {
    const found = await lookup()
    if (found?.success && found.data) return { success: true, data: found.data }
  } catch { /* still unknown: the caller keeps the payment as unconfirmed */ }
  return reply
}
