/* HexaBill app launcher: company picker and offline screen.
 * Runs inside the Windows app (window.hexabillDesktop) and the Android app (window.HexaBillNative). */
(function () {
  'use strict'

  function readConfig() {
    try {
      if (window.hexabillDesktop) return window.hexabillDesktop.getConfig()
      if (window.HexaBillNative) return JSON.parse(window.HexaBillNative.getConfig())
    } catch (e) { /* fall through */ }
    return { baseDomain: 'hexabill.company', version: '', platform: 'web', lastCompany: '' }
  }

  function openCompany(url) {
    if (window.hexabillDesktop) return window.hexabillDesktop.openCompany(url)
    if (window.HexaBillNative) return window.HexaBillNative.openCompany(url)
    window.location.href = url
  }

  var SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

  // Accepts "acme", "acme.hexabill.company" or "https://acme.hexabill.company/login".
  function toCompanyUrl(raw, baseDomain) {
    var v = String(raw || '').trim().toLowerCase()
    if (!v) return { error: 'Enter your company address.' }
    v = v.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '')
    var suffix = '.' + baseDomain
    var slug = v
    if (v === baseDomain || v === 'www' + suffix) return { error: 'Enter your own company address, not the main HexaBill site.' }
    if (v.slice(-suffix.length) === suffix) slug = v.slice(0, -suffix.length)
    else if (v.indexOf('.') !== -1) return { error: 'Use your HexaBill address, ending in ' + suffix + '.' }
    if (!SLUG.test(slug) || slug.indexOf('--') !== -1) return { error: 'That address does not look right. Use letters, numbers and dashes only.' }
    return { url: 'https://' + slug + suffix + '/' }
  }

  var cfg = readConfig()
  var params = new URLSearchParams(window.location.search)
  var $ = function (id) { return document.getElementById(id) }

  $('suffix').textContent = '.' + cfg.baseDomain
  if (cfg.version) $('version').textContent = 'HexaBill app ' + cfg.version

  if (params.get('mode') === 'offline' && params.get('url')) {
    var target = params.get('url')
    $('pick').hidden = true
    $('offline').hidden = false
    if (params.get('detail')) $('offlineText').textContent = 'Check your internet connection and try again. (' + params.get('detail') + ')'
    $('retry').addEventListener('click', function () { openCompany(target) })
    $('change').addEventListener('click', function () {
      $('offline').hidden = true
      $('pick').hidden = false
      $('company').focus()
    })
  }

  if (cfg.lastCompany) {
    try { $('company').value = new URL(cfg.lastCompany).hostname.replace('.' + cfg.baseDomain, '') } catch (e) { /* ignore */ }
  }

  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault()
    var r = toCompanyUrl($('company').value, cfg.baseDomain)
    if (r.error) {
      $('error').textContent = r.error
      $('error').hidden = false
      $('company').focus()
      return
    }
    $('error').hidden = true
    $('go').disabled = true
    $('go').textContent = 'Opening…'
    openCompany(r.url)
  })

  if (!$('pick').hidden) $('company').focus()
})()
