import api from '../../../../services/api'

// Thin client for /api/voice-bill. Every call returns { ok, status, code, message, data } so the POS can tell a refusal
// (limit reached, voice off) from a failure (network, provider). Nothing here saves a bill.
const wrap = async (call) => {
  try {
    const res = await call()
    return { ok: true, status: res.status, code: null, message: res.data?.message || '', data: res.data?.data }
  } catch (error) {
    const status = error?.response?.status
    const code = error?.response?.data?.errors?.[0] || (status ? null : 'network')
    return { ok: false, status, code, message: error?.response?.data?.message || '', data: error?.response?.data?.data }
  }
}

export const voiceBillApi = {
  status: () => wrap(() => api.get('/voice-bill/status')),
  read: (blob, language) => {
    const form = new FormData()
    const type = (blob?.type || 'audio/webm').split(';')[0]
    const ext = type.includes('mp4') || type.includes('m4a') || type.includes('aac') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'
    form.append('audio', blob, `voice-bill.${ext}`)
    if (language) form.append('language', language)
    // One try per recording: an automatic retry could count twice against the monthly limit.
    return wrap(() => api.post('/voice-bill/read', form, { _skipRetry: true, timeout: 20000 }))
  },
  duplicateCheck: (customerId, lines) => wrap(() => api.post('/voice-bill/duplicate-check', { customerId, lines })),
}
