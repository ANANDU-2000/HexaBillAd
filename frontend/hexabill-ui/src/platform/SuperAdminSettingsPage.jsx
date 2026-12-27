import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useConfirmDialog } from '../hooks/useConfirmDialog'
import {
  Shield,
  HelpCircle,
  MessageSquare,
  ExternalLink,
  Settings,
  Flag,
  Mail,
  Megaphone,
  Lock,
  Plug,
  Save,
  Construction,
  ChevronRight,
  ChevronLeft
} from 'lucide-react'
import { superAdminAPI } from '../services/index'
import { Input, Select } from '../components/Form'
import { LoadingCard, LoadingButton } from '../components/Loading'
import toast from 'react-hot-toast'

const TABS = [
  { id: 'defaults', name: 'Platform Defaults', hint: 'Trial days, currency, invoice prefix', icon: Settings, color: '#8E8E93' },
  { id: 'features', name: 'Feature Flags', hint: 'Turn features on or off', icon: Flag, color: '#5856D6' },
  { id: 'communication', name: 'Communication', hint: 'Email and notices', icon: Mail, color: '#007AFF' },
  { id: 'announcement', name: 'Announcement Banner', hint: 'Message shown to every company', icon: Megaphone, color: '#FF9500' },
  { id: 'security', name: 'Security', hint: 'Sign-in and session rules', icon: Lock, color: '#FF3B30' },
  { id: 'links', name: 'Help & Support', hint: 'Support links and contact', icon: HelpCircle, color: '#30B0C7' }
]

const CURRENCIES = [
  { value: 'AED', label: 'AED' },
  { value: 'USD', label: 'USD' },
  { value: 'INR', label: 'INR' },
  { value: 'EUR', label: 'EUR' },
  { value: 'GBP', label: 'GBP' }
]

const SuperAdminSettingsPage = () => {
  const [askConfirm, confirmDialog] = useConfirmDialog()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState('defaults')
  // Phones show the grouped list first and open one section at a time; wide screens show both side by side.
  const [mobileView, setMobileView] = useState('list')
  const [form, setForm] = useState({
    defaultTrialDays: 14,
    defaultCurrency: 'AED',
    invoicePrefix: 'INV',
    enableBranches: true,
    enableRoutes: true,
    enableAIInsights: false,
    enableWhatsApp: false,
    welcomeEmail: '',
    suspensionEmail: '',
    trialExpiryEmail: '',
    announcementText: '',
    announcementStart: '',
    announcementEnd: '',
    sessionTimeoutHours: 24,
    maxLoginAttempts: 5,
    maintenanceMode: false,
    maintenanceMessage: 'System under maintenance. Back shortly.',
    subscriptionGracePeriodDays: 5
  })

  useEffect(() => {
    fetchSettings()
  }, [])

  const fetchSettings = async () => {
    try {
      setLoading(true)
      const res = await superAdminAPI.getPlatformSettings()
      if (res?.success && res?.data) {
        const d = res.data
        setForm({
          defaultTrialDays: d.defaultTrialDays ?? 14,
          defaultCurrency: d.defaultCurrency || 'AED',
          invoicePrefix: d.invoicePrefix || 'INV',
          enableBranches: d.enableBranches !== false,
          enableRoutes: d.enableRoutes !== false,
          enableAIInsights: d.enableAIInsights === true,
          enableWhatsApp: d.enableWhatsApp === true,
          welcomeEmail: d.welcomeEmail || '',
          suspensionEmail: d.suspensionEmail || '',
          trialExpiryEmail: d.trialExpiryEmail || '',
          announcementText: d.announcementText || '',
          announcementStart: d.announcementStart || '',
          announcementEnd: d.announcementEnd || '',
          sessionTimeoutHours: d.sessionTimeoutHours ?? 24,
          maxLoginAttempts: d.maxLoginAttempts ?? 5,
          maintenanceMode: d.maintenanceMode === true,
          maintenanceMessage: d.maintenanceMessage || 'System under maintenance. Back shortly.',
          subscriptionGracePeriodDays: d.subscriptionGracePeriodDays ?? 5
        })
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error('Failed to load platform settings')
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async () => {
    try {
      setSaving(true)
      const res = await superAdminAPI.updatePlatformSettings(form)
      if (res?.success) {
        toast.success('Platform settings saved')
      } else {
        toast.error(res?.message || 'Failed to save')
      }
    } catch (e) {
      if (!e?._handledByInterceptor) toast.error(e?.response?.data?.message || 'Failed to save settings')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] p-6">
        <LoadingCard />
      </div>
    )
  }

  const TabContent = () => {
    if (activeTab === 'defaults') {
      return (
        <div className="space-y-4">
          <Input
            label="Default Trial Days"
            type="number"
            min={1}
            max={90}
            value={form.defaultTrialDays}
            onChange={(e) => setForm({ ...form, defaultTrialDays: parseInt(e.target.value, 10) || 14 })}
          />
          <Select
            label="Default Currency"
            options={CURRENCIES}
            value={form.defaultCurrency}
            onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value })}
          />
          <Input
            label="Invoice Number Prefix"
            value={form.invoicePrefix}
            onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
            placeholder="INV"
          />
        </div>
      )
    }
    if (activeTab === 'features') {
      return (
        <div className="space-y-4">
          <label className="flex items-center justify-between p-3 bg-white rounded-lg border cursor-pointer">
            <span>Enable Branches & Routes (default for new tenants)</span>
            <input
              type="checkbox"
              checked={form.enableBranches}
              onChange={(e) => setForm({ ...form, enableBranches: e.target.checked })}
              className="rounded"
            />
          </label>
          <label className="flex items-center justify-between p-3 bg-white rounded-lg border cursor-pointer">
            <span>Enable Routes</span>
            <input
              type="checkbox"
              checked={form.enableRoutes}
              onChange={(e) => setForm({ ...form, enableRoutes: e.target.checked })}
              className="rounded"
            />
          </label>
          <label className="flex items-center justify-between p-3 bg-white rounded-lg border cursor-pointer">
            <span>Enable AI Insights</span>
            <input
              type="checkbox"
              checked={form.enableAIInsights}
              onChange={(e) => setForm({ ...form, enableAIInsights: e.target.checked })}
              className="rounded"
            />
          </label>
          <label className="flex items-center justify-between p-3 bg-white rounded-lg border cursor-pointer">
            <span>Enable WhatsApp Integration</span>
            <input
              type="checkbox"
              checked={form.enableWhatsApp}
              onChange={(e) => setForm({ ...form, enableWhatsApp: e.target.checked })}
              className="rounded"
            />
          </label>
        </div>
      )
    }
    if (activeTab === 'communication') {
      return (
        <div className="space-y-4">
          <p className="text-sm text-neutral-500">Variables: {'{companyName}'}, {'{trialEndDate}'}, {'{ownerEmail}'}</p>
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Welcome Email</label>
            <textarea aria-label="Welcome Email"
              value={form.welcomeEmail}
              onChange={(e) => setForm({ ...form, welcomeEmail: e.target.value })}
              rows={4}
              className="w-full border rounded-lg px-3 py-2"
              placeholder="Welcome to HexaBill, {companyName}..."
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Suspension Notice</label>
            <textarea aria-label="Suspension Notice"
              value={form.suspensionEmail}
              onChange={(e) => setForm({ ...form, suspensionEmail: e.target.value })}
              rows={4}
              className="w-full border rounded-lg px-3 py-2"
              placeholder="Your account has been suspended..."
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-neutral-700 mb-1">Trial Expiry Warning</label>
            <textarea aria-label="Trial Expiry Warning"
              value={form.trialExpiryEmail}
              onChange={(e) => setForm({ ...form, trialExpiryEmail: e.target.value })}
              rows={4}
              className="w-full border rounded-lg px-3 py-2"
              placeholder="Your trial expires on {trialEndDate}..."
            />
          </div>
        </div>
      )
    }
    if (activeTab === 'announcement') {
      return (
        <div className="space-y-4">
          <Input
            label="Announcement Text"
            value={form.announcementText}
            onChange={(e) => setForm({ ...form, announcementText: e.target.value })}
            placeholder="e.g. Maintenance on Sunday 2am-4am UAE time"
          />
          <Input
            label="Start Date (YYYY-MM-DD)"
            type="date"
            value={form.announcementStart}
            onChange={(e) => setForm({ ...form, announcementStart: e.target.value })}
          />
          <Input
            label="End Date (YYYY-MM-DD)"
            type="date"
            value={form.announcementEnd}
            onChange={(e) => setForm({ ...form, announcementEnd: e.target.value })}
          />
        </div>
      )
    }
    if (activeTab === 'security') {
      return (
        <div className="space-y-4">
          <div className="p-4 bg-white border border-neutral-200 rounded-sm">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="flex items-center gap-2 font-medium text-warning-fg">
                <Construction className="h-5 w-5" />
                Maintenance Mode
              </span>
              <span className="flex items-center gap-2 text-sm font-medium text-warning-fg">
                {form.maintenanceMode ? 'On' : 'Off'}
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={form.maintenanceMode}
                  aria-label="Maintenance mode"
                  checked={form.maintenanceMode}
                  onChange={async (e) => {
                    // UIX-006: turning this on locks every tenant out, so confirm first and name the impact.
                    const turnOn = e.target.checked
                    if (turnOn && !(await askConfirm({
                      title: 'Turn on maintenance mode?',
                      message: 'All tenant users will see a maintenance screen until you turn it off. You still need to click Save.',
                      confirmLabel: 'Turn on',
                    }))) return
                    setForm((prev) => ({ ...prev, maintenanceMode: turnOn }))
                  }}
                  className="h-4 w-4 rounded"
                />
              </span>
            </label>
            <p className="text-sm text-warning-fg mt-2">When ON, all tenant users see a maintenance screen. SuperAdmin can still access.</p>
            {form.maintenanceMode && (
              <p className="mt-2 p-2 text-sm font-medium text-warning-fg bg-warning-bg border border-warning-border rounded">Maintenance mode is on. Tenant users see the maintenance screen.</p>
            )}
            {form.maintenanceMode && (
              <Input
                label="Maintenance Message"
                value={form.maintenanceMessage}
                onChange={(e) => setForm({ ...form, maintenanceMessage: e.target.value })}
                placeholder="System under maintenance. Back shortly."
                className="mt-3"
              />
            )}
          </div>
          <Input
            label="Session Timeout (hours)"
            type="number"
            min={1}
            max={168}
            value={form.sessionTimeoutHours}
            onChange={(e) => setForm({ ...form, sessionTimeoutHours: parseInt(e.target.value, 10) || 24 })}
          />
          <Input
            label="Max Login Attempts Before Lockout"
            type="number"
            min={3}
            max={20}
            value={form.maxLoginAttempts}
            onChange={(e) => setForm({ ...form, maxLoginAttempts: parseInt(e.target.value, 10) || 5 })}
          />
          <Input
            label="Subscription Grace Period (days)"
            type="number"
            min={0}
            max={30}
            value={form.subscriptionGracePeriodDays}
            onChange={(e) => setForm({ ...form, subscriptionGracePeriodDays: parseInt(e.target.value, 10) || 5 })}
          />
          <p className="text-sm text-neutral-500">Days of full access after subscription expires before blocking. 0 = block immediately.</p>
        </div>
      )
    }
    if (activeTab === 'links') {
      return (
        <div className="space-y-4">
          <Link
            to="/help"
            className="flex items-center justify-between p-4 bg-white rounded-2xl shadow-card hover:border-neutral-300 transition"
          >
            <span className="flex items-center gap-3">
              <HelpCircle className="h-5 w-5 text-neutral-500" />
              <span className="font-medium text-neutral-900">Help & Support</span>
            </span>
            <ExternalLink className="h-4 w-4 text-slate-500" />
          </Link>
          <Link
            to="/feedback"
            className="flex items-center justify-between p-4 bg-white rounded-2xl shadow-card hover:border-neutral-300 transition"
          >
            <span className="flex items-center gap-3">
              <MessageSquare className="h-5 w-5 text-neutral-500" />
              <span className="font-medium text-neutral-900">Feedback</span>
            </span>
            <ExternalLink className="h-4 w-4 text-slate-500" />
          </Link>
        </div>
      )
    }
    return null
  }

  return (
    <div className="w-full">
      <div className="max-w-4xl">
        <h1 data-keep-size className="text-[26px] font-bold leading-tight tracking-[-0.025em] text-text-primary md:text-[30px] xl:text-[34px] mb-6 flex items-center gap-2">
          <Shield className="h-7 w-7 text-primary-600" aria-hidden="true" />
          Platform Settings
        </h1>
        <div className="flex flex-col lg:flex-row gap-6">
          <nav
            aria-label="Settings sections"
            className={`${mobileView === 'detail' ? 'hidden lg:block' : 'block'} lg:w-72 flex-shrink-0 self-start w-full overflow-hidden rounded-2xl bg-white`}
          >
            <ul className="divide-y divide-black/[0.06]">
              {TABS.map((tab) => {
                const Icon = tab.icon
                const on = activeTab === tab.id
                return (
                  <li key={tab.id}>
                    <button
                      type="button"
                      onClick={() => { setActiveTab(tab.id); setMobileView('detail') }}
                      aria-current={on ? 'page' : undefined}
                      className={`flex w-full min-h-[56px] items-center gap-3 px-4 py-2.5 text-left transition-colors ${on ? 'lg:bg-primary-50' : 'hover:bg-neutral-50'}`}
                    >
                      <span className="hb-navtile h-8 w-8 shrink-0 rounded-lg" style={{ '--c': tab.color }}>
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-[15px] font-medium ${on ? 'lg:text-primary-700' : ''} text-neutral-900`}>{tab.name}</span>
                        <span className="block truncate text-xs text-neutral-500 lg:hidden">{tab.hint}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400 lg:hidden" aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          </nav>
          <div className={`${mobileView === 'list' ? 'hidden lg:block' : 'block'} flex-1 min-w-0 bg-white rounded-2xl shadow-card p-4 sm:p-6`}>
            <button
              type="button"
              onClick={() => setMobileView('list')}
              className="mb-4 -ml-1 inline-flex items-center gap-1 text-[15px] font-medium text-primary-600 lg:hidden"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
              Settings
            </button>
            <h2 className="mb-4 text-lg font-semibold text-neutral-900 lg:hidden">{TABS.find((t) => t.id === activeTab)?.name}</h2>
            <TabContent />
            {activeTab !== 'links' && (
              <div className="mt-6 pt-6 border-t flex justify-end">
                <LoadingButton
                  onClick={handleSave}
                  loading={saving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary-600 text-white font-medium rounded-lg hover:bg-primary-700"
                >
                  <Save className="h-4 w-4" />
                  Save
                </LoadingButton>
              </div>
            )}
          </div>
        </div>
      </div>
      {confirmDialog}
    </div>
  )
}

export default SuperAdminSettingsPage
