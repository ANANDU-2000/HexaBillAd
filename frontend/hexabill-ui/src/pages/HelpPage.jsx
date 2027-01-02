import { useState } from 'react'
import { Link } from 'react-router-dom'
import { 
  BookOpen, 
  Mail, 
  Phone, 
  Search,
  FileText,
  CheckCircle,
  ArrowRight,
  MapPin,
  Users,
  Package,
  UserPlus,
  FilePlus
} from 'lucide-react'
// Layout removed - can be used by both tenant and SuperAdmin
import { Input } from '../components/Form'
import { useBranding } from '../tenant/TenantBrandingContext'

const HelpPage = () => {
  const { companyName } = useBranding()
  const [searchQuery, setSearchQuery] = useState('')

  const faqCategories = [
    {
      title: 'Getting Started',
      icon: <BookOpen className="h-5 w-5" />,
      questions: [
        {
          q: 'How do I create my first invoice?',
          a: 'Navigate to the POS page, add products to cart, select a customer, and click "Create Invoice". The invoice will be generated automatically with a unique invoice number.'
        },
        {
          q: 'How do I add products to my inventory?',
          a: 'Go to Products page, click "Add Product", fill in the product details including name, price, stock quantity, and VAT rate, then save.'
        },
        {
          q: 'How do I manage customers?',
          a: 'Visit the Customers page to add, edit, or view customer information. You can track customer balances and payment history from the Customer Ledger.'
        }
      ]
    },
    {
      title: 'Billing & Invoices',
      icon: <FileText className="h-5 w-5" />,
      questions: [
        {
          q: 'How do I customize my invoice header?',
          a: 'Go to Settings > Company Settings and update your company name (English and Arabic), address, phone, and VAT number. These will appear on all invoices.'
        },
        {
          q: 'Can I print invoices?',
          a: 'Yes! After creating an invoice, click the print button. You can choose to print directly or save as PDF.'
        },
        {
          q: 'How do I track payments?',
          a: 'Use the Payments page to record customer payments. The system automatically updates customer balances and invoice payment status.'
        }
      ]
    },
    {
      title: 'Reports & Analytics',
      icon: <CheckCircle className="h-5 w-5" />,
      questions: [
        {
          q: 'What reports are available?',
          a: 'You can view sales reports, profit reports, outstanding invoices, customer ledgers, and more from the Reports page.'
        },
        {
          q: 'How do I export data?',
          a: 'Most report pages have an export button that allows you to download data as Excel or CSV files.'
        }
      ]
    }
  ]

  const contactMethods = [
    {
      icon: <Mail className="h-5 w-5" />,
      title: 'Email Support',
      description: 'hexastack78@gmail.com',
      action: 'mailto:hexastack78@gmail.com'
    },
    {
      icon: <Phone className="h-5 w-5" />,
      title: 'Phone Support (India)',
      description: '+91 75919 99365',
      action: 'tel:+917591999365'
    }
  ]

  const filteredFAQs = faqCategories.map(category => ({
    ...category,
    questions: category.questions.filter(q => 
      q.q.toLowerCase().includes(searchQuery.toLowerCase()) ||
      q.a.toLowerCase().includes(searchQuery.toLowerCase())
    )
  })).filter(category => category.questions.length > 0)

  const helpSections = [
    { id: 'getting-started', label: 'Getting started' },
    { id: 'faqs', label: 'FAQs' },
    { id: 'quick-tips', label: 'Quick tips' },
    { id: 'contact-support', label: 'Contact Support' },
    { id: 'quick-links', label: 'Quick Links' }
  ]

  const scrollToSection = (id) => {
    const el = document.getElementById(id)
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="bg-neutral-50 pb-8">
      <div className="flex flex-col lg:flex-row gap-6 lg:gap-8">
        {/* Sidebar — sticky on desktop */}
        <aside className="hidden flex-shrink-0 lg:block lg:w-56">
          <nav className="rounded-2xl bg-white p-4 shadow-card lg:sticky lg:top-[calc(var(--hb-top)+1rem)]">
            <h2 className="text-sm font-semibold text-neutral-500 mb-3">On this page</h2>
            <ul className="space-y-1">
              {helpSections.map(({ id, label }) => (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(id)}
                    className="w-full text-left px-3 py-2 text-sm text-neutral-700 hover:bg-primary-50 hover:text-primary-700 rounded-md transition"
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </aside>

        {/* Main content */}
        <div className="flex-1 min-w-0 space-y-6">
        {/* Header */}
        <div data-page-header>
          <div className="min-w-0">
            <h1 data-keep-size className="text-[22px] font-bold leading-7 tracking-[-0.02em] text-text-primary md:text-[28px] md:leading-[34px]">Help & Support</h1>
            <p className="mt-0.5 text-[15px] text-neutral-500">Find answers and get help with {companyName}</p>
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-card sm:p-5">
          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-5 w-5 text-slate-500" />
            <Input
              type="text"
              placeholder="Search for help..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
        </div>

        {/* Getting started — mirrors OWNER_WORKFLOW.md */}
        <div id="getting-started" className="rounded-2xl bg-white p-5 shadow-card sm:p-6 scroll-mt-4">
          <div className="flex items-center space-x-2 mb-4">
            <BookOpen className="h-5 w-5 text-primary-600" />
            <h2 className="text-[17px] font-semibold text-neutral-900">Getting started (recommended order)</h2>
          </div>
          <p className="text-neutral-600 text-sm mb-4">
            Set up your company in this order: company & VAT first, then branches and routes, then staff, products, customers, and your first invoice.
          </p>
          <ol className="space-y-2">
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">1</span>
              <Link to="/settings" className="flex items-center gap-2 text-primary-600 hover:underline">
                Company info & VAT
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">2</span>
              <Link to="/branches" className="flex items-center gap-2 text-primary-600 hover:underline">
                Branches
                <MapPin className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">3</span>
              <Link to="/branches" className="flex items-center gap-2 text-primary-600 hover:underline">
                Routes (optional)
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">4</span>
              <Link to="/users" className="flex items-center gap-2 text-primary-600 hover:underline">
                Users (staff)
                <Users className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">5</span>
              <Link to="/products" className="flex items-center gap-2 text-primary-600 hover:underline">
                Products
                <Package className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">6</span>
              <Link to="/purchases" className="flex items-center gap-2 text-primary-600 hover:underline">
                Purchases (optional)
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">7</span>
              <Link to="/customers" className="flex items-center gap-2 text-primary-600 hover:underline">
                Customers
                <UserPlus className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
            <li className="flex items-center gap-3">
              <span className="flex-shrink-0 w-6 h-6 rounded-full bg-neutral-200 text-neutral-700 text-xs font-medium flex items-center justify-center">8</span>
              <Link to="/pos" className="flex items-center gap-2 text-primary-600 hover:underline">
                First invoice (POS or Sales Ledger)
                <FilePlus className="h-4 w-4" />
                <ArrowRight className="h-4 w-4" />
              </Link>
            </li>
          </ol>
        </div>

        {/* FAQ Categories */}
        {searchQuery.trim() && filteredFAQs.length === 0 && (
          <div className="rounded-2xl bg-white p-6 text-center" role="status">
            <p className="font-semibold text-neutral-900">No answers for “{searchQuery.trim()}”</p>
            <p className="mt-1 text-sm text-neutral-600">Try another word, or contact support below.</p>
            <button type="button" onClick={() => setSearchQuery('')} className="mt-3 inline-flex min-h-[40px] items-center rounded-lg bg-neutral-100 px-4 text-sm font-medium text-neutral-900 hover:bg-neutral-200">Clear search</button>
          </div>
        )}
        {filteredFAQs.length > 0 && (
          <div id="faqs" className="space-y-6 scroll-mt-4">
            {filteredFAQs.map((category, idx) => (
              <div key={idx} className="rounded-2xl bg-white p-5 shadow-card sm:p-6">
                <div className="flex items-center space-x-2 mb-4">
                  <div className="text-primary-600">{category.icon}</div>
                  <h2 className="text-[17px] font-semibold text-neutral-900">{category.title}</h2>
                </div>
                <div className="space-y-4">
                  {category.questions.map((faq, qIdx) => (
                    <div key={qIdx} className="border-primary-500 pl-4">
                      <h3 className="font-semibold text-neutral-900 mb-2">{faq.q}</h3>
                      <p className="text-neutral-600 text-sm">{faq.a}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Quick tips — daily-work tips */}
        <div className="rounded-2xl bg-white p-5 shadow-card sm:p-6">
          <h2 className="text-[17px] font-semibold text-neutral-900 mb-2">Tips for everyday work</h2>
          <ul className="text-neutral-600 text-sm space-y-1.5 list-disc list-inside">
            <li>Complete company & VAT in Settings first, then add branches and routes.</li>
            <li>Use the <strong>Get started</strong> checklist on the Dashboard to track setup progress.</li>
            <li>Use <strong>Reports</strong> for sales, profit, and aging to make data-driven decisions.</li>
            <li>Use <strong>Customer Ledger</strong> and <strong>Payments</strong> to track collections and cash flow.</li>
          </ul>
        </div>

        {/* Contact Support */}
        <div id="contact-support" className="rounded-2xl bg-white p-5 shadow-card sm:p-6 scroll-mt-4">
          <h2 className="text-[17px] font-semibold text-neutral-900 mb-2">Contact support</h2>
          <p className="text-neutral-600 mb-5">
            Can't find what you're looking for? Our support team is here to help.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {contactMethods.map((method, idx) => (
              <a
                key={idx}
                href={method.action}
                className="rounded-xl bg-neutral-50 p-4 transition-colors duration-150 hover:bg-neutral-100"
              >
                <div className="flex items-center space-x-3 mb-2">
                  <div className="text-primary-600">{method.icon}</div>
                  <h3 className="font-semibold text-neutral-900">{method.title}</h3>
                </div>
                <p className="text-sm text-neutral-600 font-medium">{method.description}</p>
              </a>
            ))}
          </div>
        </div>

        {/* Quick Links */}
        <div id="quick-links" className="rounded-2xl bg-white p-5 shadow-card sm:p-6 scroll-mt-4">
          <h2 className="mb-3 text-[17px] font-semibold text-neutral-900">Quick links</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <a href="/feedback" className="flex min-h-[44px] items-center justify-between rounded-xl bg-neutral-50 px-3 text-neutral-800 transition-colors duration-150 hover:bg-neutral-100">
              <span>Send feedback</span>
              <ArrowRight className="h-5 w-5" />
            </a>
            <a href="/settings" className="flex min-h-[44px] items-center justify-between rounded-xl bg-neutral-50 px-3 text-neutral-800 transition-colors duration-150 hover:bg-neutral-100">
              <span>Settings</span>
              <ArrowRight className="h-5 w-5" />
            </a>
          </div>
        </div>
        </div>
      </div>
    </div>
  )
}

export default HelpPage
