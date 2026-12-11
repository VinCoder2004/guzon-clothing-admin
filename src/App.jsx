import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  LayoutDashboard, Package, Tags, Boxes, Truck, Users, ShoppingBag, Database,
  ChartNoAxesCombined, Bell, Settings as SettingsIcon, LogOut, Search,
  Menu, X, FileText, Sun, Moon
} from 'lucide-react'
import { supabase } from './supabase.js'
import { AreaChart, Donut, HBars, Kpi, Seg, Delta, buildTrend, groupSum, pesoCompact } from './charts.jsx'

const NAV = [
  ['Workspace', [['Dashboard', LayoutDashboard], ['Products', Package], ['Categories', Tags], ['Inventory', Boxes]]],
  ['Relationships', [['Suppliers', Truck], ['Customers', Users]]],
  ['Operations', [['Purchasing', FileText], ['Sales / Orders', ShoppingBag], ['Data Management', Database]]],
  ['Insights', [['Reports', ChartNoAxesCombined]]],
  ['System', [['Notifications', Bell], ['Settings', SettingsIcon]]],
]
const money = value => `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const number = value => Number(value || 0).toLocaleString('en-PH')
const shortDate = value => value ? new Date(value).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: '2-digit' }) : '—'
const dateTime = value => value ? new Date(value).toLocaleString('en-PH') : '—'
const localDateKey = value => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
const norm = value => String(value ?? '').trim()
const isPaid = status => ['paid', 'completed', 'complete'].includes(String(status || '').toLowerCase())
const isAdminRole = role => String(role || '').toLowerCase().includes('admin')

async function fetchAllRows(buildQuery, pageSize = 1000) {
  const rows = []
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1)
    if (error) return { data: null, error }
    const batch = data || []
    rows.push(...batch)
    if (batch.length < pageSize) break
  }
  return { data: rows, error: null }
}
const errText = error => error?.message || 'An unexpected error occurred.'

function Badge({ children }) {
  const value = String(children || '')
  const lower = value.toLowerCase()
  const className = ['active', 'in stock', 'completed', 'received', 'paid', 'read'].includes(lower)
    ? 'green'
    : ['low stock', 'pending', 'ordered', 'processing', 'unread', 'draft'].includes(lower)
      ? 'amber'
      : ['out of stock', 'inactive', 'cancelled', 'refunded', 'discontinued'].includes(lower)
        ? 'red' : 'blue'
  return <span className={`badge ${className}`}>{value || '—'}</span>
}

function Button({ children, onClick, kind = 'primary', small = false, disabled = false, type = 'button' }) {
  return <button type={type} disabled={disabled} onClick={onClick} className={`btn ${kind} ${small ? 'small' : ''}`}>
    {children}
  </button>
}

function Metric({ label, value, sub, tone = '' }) {
  const emphasis = ['amber', 'red'].includes(tone) ? tone : ''
  return <div className={`metric ${emphasis}`}><div className="metric-top">{label}</div><strong>{value}</strong><small>{sub}</small></div>
}

function Modal({ title, close, children, footer, wide = false }) {
  return <div className="overlay" onMouseDown={e => e.target === e.currentTarget && close()}>
    <div className={`modal ${wide ? 'modal-wide' : ''}`}>
      <div className="modal-head"><div><h3>{title}</h3><p>Complete the required details below.</p></div>
        <button className="icon-btn" onClick={close} aria-label="Close"><X size={20} strokeWidth={1.75} /></button>
      </div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </div>
  </div>
}

function Field({ label, value, onChange, placeholder = '', type = 'text', required = false, disabled = false, min, step, rows }) {
  return <label className="field"><span>{label}{required ? ' *' : ''}</span>
    {rows
      ? <textarea rows={rows} value={value ?? ''} onChange={e => onChange?.(e.target.value)} placeholder={placeholder} disabled={disabled} />
      : <input type={type} value={value ?? ''} onChange={e => onChange?.(e.target.value)} placeholder={placeholder} required={required} disabled={disabled} min={min} step={step} />}
  </label>
}

function SelectField({ label, value, onChange, options, required = false, disabled = false }) {
  return <label className="field"><span>{label}{required ? ' *' : ''}</span>
    <select className="select" value={value ?? ''} onChange={e => onChange(e.target.value)} required={required} disabled={disabled}>
      {options.map(option => <option key={String(option.value)} value={option.value}>{option.label}</option>)}
    </select>
  </label>
}

function DataTable({ headers, rows, empty = 'No records found.', pageSize = 10 }) {
  const [page, setPage] = useState(0)
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize))
  const rowSignature = rows.map(row => String(row.key ?? '')).join('|')
  useEffect(() => setPage(0), [rowSignature])
  useEffect(() => {
    setPage(current => Math.min(current, pageCount - 1))
  }, [pageCount])
  const visibleRows = rows.slice(page * pageSize, (page + 1) * pageSize)
  const start = rows.length ? page * pageSize + 1 : 0
  const end = Math.min((page + 1) * pageSize, rows.length)
  return <div className="table-wrap"><table><thead><tr>{headers.map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{visibleRows.map((row, i) => <tr key={row.key || (start + i)}>{row.cells.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
  </table>{rows.length === 0 && <div className="empty">{empty}</div>}
    <div className="table-foot"><span>Showing {start}–{end} of {rows.length} record(s)</span>
      {rows.length > pageSize && <div className="pagination"><button type="button" disabled={page === 0} onClick={() => setPage(current => Math.max(0, current - 1))}>‹</button><button type="button" className="current" aria-current="page">{page + 1} / {pageCount}</button><button type="button" disabled={page >= pageCount - 1} onClick={() => setPage(current => Math.min(pageCount - 1, current + 1))}>›</button></div>}
    </div>
  </div>
}

function MiniTable({ headers, rows }) {
  return <DataTable headers={headers} rows={rows.map((cells, i) => ({ key: i, cells }))} />
}

function exportCSV(filename, rows) {
  const escape = value => {
    const text = String(value ?? '')
    return `"${text.replaceAll('"', '""')}"`
  }
  const csv = rows.map(row => row.map(escape).join(',')).join('\r\n')
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function App({ authProfile, onSignOut }) {
  const orgId = authProfile?.org_id
  const roleName = authProfile?.roles?.role_name || 'Staff'
  const isAdmin = isAdminRole(roleName)

  const [page, setPage] = useState(() => sessionStorage.getItem('pretail:lastPage') || 'Dashboard')
  const [tab, setTab] = useState(() => sessionStorage.getItem(`pretail:tab:${sessionStorage.getItem('pretail:lastPage') || 'Dashboard'}`) || 'All')
  const [search, setSearch] = useState('')
  const [period, setPeriod] = useState('30')
  const [trendMetric, setTrendMetric] = useState('value')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [dark, setDark] = useState(() => {
    try { const saved = localStorage.getItem('pretail:dark'); if (saved !== null) return saved === '1' } catch { /* storage unavailable */ }
    return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: dark)').matches
  })
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    document.body.style.background = dark ? '#0f1724' : '#f5f7fa'
  }, [dark])
  const chooseDark = value => { setDark(value); try { localStorage.setItem('pretail:dark', value ? '1' : '0') } catch { /* ignore */ } }
  const [mobile, setMobile] = useState(false)
  const [modal, setModal] = useState('')
  const [record, setRecord] = useState(null)
  const [form, setForm] = useState({})
  const [lineItems, setLineItems] = useState([])
  const [lineDraft, setLineDraft] = useState({ productId: '', quantity: '1', unitCost: '' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [loadError, setLoadError] = useState('')
  const [loading, setLoading] = useState(true)

  const [products, setProducts] = useState([])
  const [categories, setCategories] = useState([])
  const [suppliers, setSuppliers] = useState([])
  const [customers, setCustomers] = useState([])
  const [transactions, setTransactions] = useState([])
  const [transactionItems, setTransactionItems] = useState([])
  const [purchaseOrders, setPurchaseOrders] = useState([])
  const [stockHistory, setStockHistory] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [notifications, setNotifications] = useState([])
  const [notificationsAvailable, setNotificationsAvailable] = useState(false)
  const [settings, setSettings] = useState({ company: {}, store: {}, preferences: {} })

  const toast = useCallback(message => {
    setNotice(message)
    window.clearTimeout(window.__pretailToastTimer)
    window.__pretailToastTimer = window.setTimeout(() => setNotice(''), 3800)
  }, [])

  const refreshAll = useCallback(async () => {
    if (!orgId) {
      setLoading(false)
      setLoadError('Your staff profile is not assigned to an organization.')
      return
    }
    setLoading(true)
    setLoadError('')

    const requests = await Promise.allSettled([
      fetchAllRows(() => supabase.from('categories').select('category_id,org_id,category_name,description,status').eq('org_id', orgId).order('category_name').order('category_id')),
      fetchAllRows(() => supabase.from('products').select('product_id,org_id,sku,product_name,category_id,supplier_id,size,color,selling_price,cost_price,description,status,created_at,inventory(current_stock,reorder_level)').eq('org_id', orgId).order('created_at', { ascending: false }).order('product_id')),
      isAdmin
        ? fetchAllRows(() => supabase.from('suppliers').select('supplier_id,org_id,supplier_name,contact_person,phone,email,address,payment_terms,status').eq('org_id', orgId).order('supplier_name').order('supplier_id'))
        : Promise.resolve({ data: [], error: null }),
      fetchAllRows(() => supabase.from('customers').select('customer_id,org_id,full_name,email,phone,address,segment,registration_date').eq('org_id', orgId).order('registration_date', { ascending: false }).order('customer_id')),
      fetchAllRows(() => supabase.from('transactions').select('transaction_id,org_id,customer_id,user_id,txn_datetime,subtotal,discount,total_amount,status,customers(full_name),payments(payment_method,payment_status,reference_number)').eq('org_id', orgId).order('txn_datetime', { ascending: false }).order('transaction_id')),
      fetchAllRows(() => supabase.from('transaction_items').select('txn_item_id,transaction_id,product_id,quantity,unit_price,subtotal,products(product_name,sku),transactions!inner(org_id,txn_datetime,status,subtotal,discount)').eq('transactions.org_id', orgId).order('txn_item_id')),
      isAdmin
        ? fetchAllRows(() => supabase.from('purchase_orders').select('purchase_id,org_id,supplier_id,user_id,purchase_date,expected_date,status,total_cost,reference_number,suppliers(supplier_name),purchase_items(purchase_item_id,product_id,quantity,unit_cost,subtotal,products(product_name,sku))').eq('org_id', orgId).order('purchase_date', { ascending: false }).order('purchase_id'))
        : Promise.resolve({ data: [], error: null }),
      fetchAllRows(() => supabase.from('stock_adjustments').select('adjustment_id,product_id,user_id,adjustment_type,quantity,reason,adjustment_date,reference,notes,products!inner(sku,product_name,org_id)').eq('products.org_id', orgId).order('adjustment_date', { ascending: false }).order('adjustment_id')),
      isAdmin
        ? fetchAllRows(() => supabase.from('audit_logs').select('log_id,user_id,action,module,entity_id,details,created_at').order('created_at', { ascending: false }).order('log_id'))
        : Promise.resolve({ data: [], error: null }),
      fetchAllRows(() => supabase.from('system_notifications').select('notification_id,title,message,category,entity_id,read_at,created_at').eq('org_id', orgId).order('created_at', { ascending: false }).order('notification_id')),
      isAdmin
        ? fetchAllRows(() => supabase.from('system_settings').select('setting_id,org_id,setting_key,setting_value,updated_at').eq('org_id', orgId).order('updated_at', { ascending: false }).order('setting_id'))
        : Promise.resolve({ data: [], error: null }),
    ])
    const value = (index) => requests[index].status === 'fulfilled' ? requests[index].value : { data: null, error: requests[index].reason }
    const [cat, prod, sup, cus, tx, items, po, history, audit, notes, prefs] = requests.map((_, i) => value(i))
    const errors = []
    const setRows = (result, setter, name, map = data => data || []) => {
      if (result.error) {
        errors.push(`${name}: ${errText(result.error)}`)
        setter([]) // Never present stale rows as live data after a failed refresh.
      } else setter(map(result.data))
    }

    setRows(cat, setCategories, 'Categories', rows => rows || [])
    setRows(prod, setProducts, 'Products', rows => (rows || []).map(p => {
      const inv = Array.isArray(p.inventory) ? p.inventory[0] : p.inventory
      const stock = Number(inv?.current_stock || 0)
      const reorder = Number(inv?.reorder_level || 0)
      const status = p.status === 'inactive' ? 'Inactive' : stock <= 0 ? 'Out of stock' : stock <= reorder ? 'Low stock' : 'In stock'
      return { ...p, current_stock: stock, reorder_level: reorder, inventory_status: status }
    }))
    setRows(sup, setSuppliers, 'Suppliers')
    setRows(cus, setCustomers, 'Customers')
    setRows(tx, setTransactions, 'Transactions')
    setRows(items, setTransactionItems, 'Transaction items')
    setRows(po, setPurchaseOrders, 'Purchase orders')
    setRows(history, setStockHistory, 'Inventory history')
    setRows(audit, setAuditLogs, 'Audit logs')
    if (notes.error) {
      // Notifications are an additional table created by migration 003; retain derived alerts until it is installed.
      setNotificationsAvailable(false)
      setNotifications([])
      errors.push(`Notifications: ${errText(notes.error)}`)
    } else {
      setNotificationsAvailable(true)
      setNotifications(notes.data || [])
    }

    if (prefs.error) errors.push(`Settings: ${errText(prefs.error)}`)
    else {
      const next = { company: {}, store: {}, preferences: {} }
      ;(prefs.data || []).forEach(row => {
        if (['company', 'store', 'preferences'].includes(row.setting_key)) next[row.setting_key] = row.setting_value || {}
      })
      setSettings(next)
      if (localStorage.getItem('pretail:dark') === null) setDark(Boolean(next.preferences.dark_mode))
    }
    setLoadError(errors.length ? errors.join(' · ') : '')
    setLoading(false)
  }, [orgId, isAdmin])

  useEffect(() => {
    sessionStorage.setItem('pretail:lastPage', page)
  }, [page])
  useEffect(() => {
    sessionStorage.setItem(`pretail:tab:${page}`, tab)
  }, [page, tab])
  useEffect(() => {
    refreshAll()
  }, [refreshAll])

  const productsActive = products.filter(p => p.status !== 'inactive' && p.status !== 'discontinued')
  // Each product row is one size/color SKU. Unique products = distinct names; product listings = distinct name + color (one storefront card per color).
  const norm1 = v => String(v || '').trim().toLowerCase()
  const uniqueProducts = new Set(productsActive.map(p => norm1(p.product_name)).filter(Boolean)).size
  const productListings = new Set(productsActive.filter(p => norm1(p.product_name)).map(p => `${norm1(p.product_name)}|${norm1(p.color)}`)).size
  const totalStock = products.reduce((sum, p) => sum + Number(p.current_stock || 0), 0)
  const lowProducts = products.filter(p => p.status !== 'inactive' && p.current_stock > 0 && p.current_stock <= p.reorder_level)
  const outProducts = products.filter(p => p.status !== 'inactive' && p.current_stock <= 0)
  const completedTransactions = transactions.filter(t => isPaid(t.status))
  const salesTotal = completedTransactions.reduce((sum, t) => sum + Number(t.total_amount || 0), 0)
  const salesPeriod = completedTransactions.filter(t => {
    const d = new Date(t.txn_datetime)
    if (dateFrom && d < new Date(`${dateFrom}T00:00:00`)) return false
    if (dateTo && d > new Date(`${dateTo}T23:59:59.999`)) return false
    if (dateFrom || dateTo) return true
    if (period === 'all') return true
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - Number(period))
    return d >= cutoff
  })
  const periodSales = salesPeriod.reduce((sum, t) => sum + Number(t.total_amount || 0), 0)
  const dashboardSales = completedTransactions.filter(t => {
    if (period === 'all') return true
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - Number(period))
    return new Date(t.txn_datetime) >= cutoff
  }).reduce((sum, t) => sum + Number(t.total_amount || 0), 0)
  const costValue = products.reduce((sum, p) => sum + Number(p.cost_price || 0) * Number(p.current_stock || 0), 0)
  const pendingTransactions = transactions.filter(t => String(t.status).toLowerCase() === 'pending')
  const unpaid = transactions.filter(t => (t.payments?.payment_status || '').toLowerCase() === 'pending')

  const updateForm = (key, value) => setForm(old => ({ ...old, [key]: value }))
  const openModal = (name, data = null) => {
    setRecord(data)
    setForm(data ? { ...data } : (name === 'Stock In' || name === 'Stock Out' || name === 'Stock Adjustment' ? { product_id: productsActive[0]?.product_id || '', quantity: '1', adjustment_type: 'decrease' } : {}))
    setLineItems([])
    setLineDraft({ productId: productsActive[0]?.product_id || '', quantity: '1', unitCost: productsActive[0]?.cost_price ?? '0' })
    setModal(name)
  }
  const closeModal = () => {
    if (busy) return
    setModal('')
    setRecord(null)
    setForm({})
    setLineItems([])
  }
  const run = async (fn, successMessage) => {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      if (successMessage) toast(successMessage)
      await refreshAll()
      setModal('')
      setRecord(null)
      setForm({})
      setLineItems([])
    } catch (error) {
      toast(errText(error))
    } finally {
      setBusy(false)
    }
  }
  const requireOrg = () => {
    if (!orgId) throw new Error('Your staff profile is not assigned to an organization.')
  }
  const saveProduct = () => run(async () => {
    requireOrg()
    const sku = norm(form.sku).toUpperCase()
    const productName = norm(form.product_name || form.name)
    const price = Number(form.selling_price ?? form.price ?? 0)
    const cost = Number(form.cost_price ?? form.cost ?? 0)
    const reorder = Number(form.reorder_level ?? form.reorder ?? 10)
    const initialStock = Number(form.initial_stock ?? form.stock ?? 0)
    if (!sku || !productName) throw new Error('SKU and product name are required.')
    if (![price, cost, reorder, initialStock].every(Number.isFinite) || price < 0 || cost < 0 || reorder < 0 || initialStock < 0 || !Number.isInteger(reorder) || !Number.isInteger(initialStock)) throw new Error('Prices must be non-negative and stock/reorder values must be whole numbers.')
    const duplicate = products.find(p => p.sku.toLowerCase() === sku.toLowerCase() && p.product_id !== record?.product_id)
    if (duplicate) throw new Error('That SKU is already used by another product.')
    const { error } = await supabase.rpc('save_clothing_product', {
      p_product_id: record?.product_id || null,
      p_sku: sku,
      p_product_name: productName,
      p_category_id: form.category_id || null,
      p_supplier_id: form.supplier_id || null,
      p_size: norm(form.size) || null,
      p_color: norm(form.color) || null,
      p_cost_price: cost,
      p_selling_price: price,
      p_description: norm(form.description) || null,
      p_status: form.status || record?.status || 'active',
      p_reorder_level: reorder,
      p_initial_stock: record ? 0 : initialStock
    })
    if (error) throw error
  }, record ? 'Product updated. Existing inventory balance was preserved.' : 'Product created successfully.')

  const archiveProduct = async product => {
    if (!isAdmin) return toast('Only an administrator can archive products.')
    if (!window.confirm(`Archive ${product.product_name}? It will remain in transaction history.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('archive_clothing_product', { p_product_id: product.product_id })
    if (error) toast(`Could not archive product: ${errText(error)}`)
    else { toast('Product archived.'); await refreshAll() }
    setBusy(false)
  }

  const saveCategory = () => run(async () => {
    requireOrg()
    const name = norm(form.category_name || form.name)
    if (!name) throw new Error('Category name is required.')
    const duplicate = categories.find(c => c.category_name.toLowerCase() === name.toLowerCase() && c.category_id !== record?.category_id)
    if (duplicate) throw new Error('A category with that name already exists.')
    const { error } = await supabase.rpc('save_clothing_category', {
      p_category_id: record?.category_id || null,
      p_category_name: name,
      p_description: norm(form.description) || null,
      p_status: form.status || 'active'
    })
    if (error) throw error
  }, record ? 'Category updated.' : 'Category created.')

  const saveSupplier = () => run(async () => {
    requireOrg()
    const name = norm(form.supplier_name || form.name)
    if (!name) throw new Error('Supplier name is required.')
    const { error } = await supabase.rpc('save_clothing_supplier', {
      p_supplier_id: record?.supplier_id || null,
      p_supplier_name: name,
      p_contact_person: norm(form.contact_person || form.contact) || null,
      p_phone: norm(form.phone) || null,
      p_email: norm(form.email) || null,
      p_address: norm(form.address) || null,
      p_payment_terms: norm(form.payment_terms) || null,
      p_status: form.status || 'active'
    })
    if (error) throw error
  }, record ? 'Supplier updated.' : 'Supplier created.')

  const saveCustomer = () => run(async () => {
    requireOrg()
    const name = norm(form.full_name || form.customer_name)
    if (!name) throw new Error('Customer name is required.')
    const { error } = await supabase.rpc('save_clothing_customer', {
      p_customer_id: record?.customer_id || null,
      p_full_name: name,
      p_email: norm(form.email) || null,
      p_phone: norm(form.phone) || null,
      p_address: norm(form.address) || null,
      p_segment: form.segment || 'Regular'
    })
    if (error) throw error
  }, record ? 'Customer updated.' : 'Customer created.')

  const saveStock = () => run(async () => {
    requireOrg()
    const product = products.find(p => p.product_id === form.product_id)
    const qty = Number(form.quantity)
    if (!product) throw new Error('Select a saved product.')
    if (!Number.isInteger(qty) || qty <= 0) throw new Error('Quantity must be a positive whole number.')
    const type = modal === 'Stock In' ? 'increase' : modal === 'Stock Out' ? 'decrease' : (form.adjustment_type || 'decrease')
    if (!['increase', 'decrease'].includes(type)) throw new Error('Choose whether the correction increases or decreases stock.')
    if (!norm(form.reason)) throw new Error('A reason is required.')
    const { error } = await supabase.rpc('record_clothing_stock_movement', {
      p_product_id: product.product_id, p_adjustment_type: type, p_quantity: qty,
      p_reason: norm(form.reason), p_reference: norm(form.reference) || null, p_notes: norm(form.notes) || null
    })
    if (error) throw error
  }, 'Inventory movement recorded.')

  const addLineItem = kind => {
    const product = productsActive.find(p => p.product_id === lineDraft.productId)
    const qty = Number(lineDraft.quantity)
    const cost = Number(lineDraft.unitCost || product?.cost_price || 0)
    if (!product) return toast('Select an active product.')
    if (!Number.isInteger(qty) || qty <= 0) return toast('Quantity must be a positive whole number.')
    if (kind === 'purchase' && (!Number.isFinite(cost) || cost < 0)) return toast('Enter a valid unit cost.')
    const existing = lineItems.find(item => item.product_id === product.product_id)
    if (kind === 'sale' && qty + Number(existing?.quantity || 0) > Number(product.current_stock || 0)) {
      return toast(`Only ${number(product.current_stock)} unit(s) are available for ${product.product_name}.`)
    }
    if (existing) {
      setLineItems(items => items.map(item => item.product_id === product.product_id ? { ...item, quantity: item.quantity + qty } : item))
    } else {
      setLineItems(items => [...items, {
        product_id: product.product_id, sku: product.sku, product_name: product.product_name,
        quantity: qty, unit_price: product.selling_price, unit_cost: cost
      }])
    }
  }

  const createSale = () => run(async () => {
    requireOrg()
    if (!lineItems.length) throw new Error('Add at least one product to the sale.')
    const discount = Number(form.discount || 0)
    if (!Number.isFinite(discount) || discount < 0) throw new Error('Discount must be a non-negative amount.')
    const subtotal = lineItems.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
    if (discount > subtotal) throw new Error('Discount cannot exceed the subtotal.')
    const items = lineItems.map(item => ({ product_id: item.product_id, quantity: item.quantity }))
    const { data, error } = await supabase.rpc('create_clothing_sale', {
      p_customer_id: form.customer_id || null,
      p_items: items,
      p_discount: discount,
      p_payment_method: form.payment_method || 'Cash',
      p_payment_status: form.payment_status || 'paid',
      p_reference_number: norm(form.reference_number) || null,
      p_notes: norm(form.notes) || null
    })
    if (error) throw error
    toast(`Sale created: ${data?.reference_number || data?.transaction_id || 'saved'}`)
  })

  const createPurchase = () => run(async () => {
    requireOrg()
    if (!form.supplier_id) throw new Error('Select a supplier.')
    if (!lineItems.length) throw new Error('Add at least one product to the purchase order.')
    const items = lineItems.map(item => ({ product_id: item.product_id, quantity: item.quantity, unit_cost: item.unit_cost }))
    const { data, error } = await supabase.rpc('create_clothing_purchase_order', {
      p_supplier_id: form.supplier_id,
      p_expected_date: form.expected_date || null,
      p_reference_number: norm(form.reference_number) || null,
      p_notes: norm(form.notes) || null,
      p_items: items
    })
    if (error) throw error
    toast(`Purchase order created: ${data?.reference_number || data?.purchase_id || 'saved'}`)
  })

  const receivePurchase = async po => {
    if (!window.confirm(`Receive all items on ${po.reference_number || po.purchase_id}? This will add the ordered quantities to inventory.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('receive_clothing_purchase_order', { p_purchase_id: po.purchase_id, p_notes: 'Received from Purchasing screen' })
    if (error) toast(`Could not receive purchase: ${errText(error)}`)
    else { toast('Purchase received. Inventory has been updated.'); await refreshAll() }
    setBusy(false)
  }

  const cancelPurchase = async po => {
    if (!window.confirm(`Cancel ${po.reference_number || po.purchase_id}? Received purchase orders cannot be cancelled.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('cancel_clothing_purchase_order', { p_purchase_id: po.purchase_id, p_reason: 'Cancelled by authorized staff' })
    if (error) toast(`Could not cancel purchase: ${errText(error)}`)
    else { toast('Purchase order cancelled.'); await refreshAll() }
    setBusy(false)
  }

  const recordPayment = () => run(async () => {
    if (!record?.transaction_id) throw new Error('The selected transaction could not be identified.')
    const { error } = await supabase.rpc('record_clothing_payment', {
      p_transaction_id: record.transaction_id,
      p_payment_method: form.payment_method || 'Cash',
      p_reference_number: norm(form.reference_number) || null
    })
    if (error) throw error
  }, 'Payment recorded. Transaction marked completed.')

  const cancelSale = async sale => {
    if (!window.confirm(`Cancel transaction ${String(sale.transaction_id).slice(0, 8)}? Its stock deduction will be reversed.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('cancel_clothing_sale', { p_transaction_id: sale.transaction_id, p_reason: 'Cancelled by authorized staff' })
    if (error) toast(`Could not cancel transaction: ${errText(error)}`)
    else { toast('Transaction cancelled and stock restored.'); await refreshAll() }
    setBusy(false)
  }

  const refundSale = async sale => {
    if (!window.confirm(`Refund paid transaction ${String(sale.transaction_id).slice(0, 8)}? This marks it refunded and restores the sold quantities to inventory. Process the actual money refund through your payment provider/cash procedure separately.`)) return
    setBusy(true)
    const { error } = await supabase.rpc('refund_clothing_sale', { p_transaction_id: sale.transaction_id, p_reason: 'Refund processed by store' })
    if (error) toast(`Could not refund transaction: ${errText(error)}`)
    else { toast('Transaction marked refunded and inventory restored. Complete the actual money refund separately.'); await refreshAll() }
    setBusy(false)
  }

  const openTransaction = async sale => {
    setBusy(true)
    const { data, error } = await supabase.from('transaction_items')
      .select('txn_item_id,product_id,quantity,unit_price,subtotal,products(product_name,sku)')
      .eq('transaction_id', sale.transaction_id)
    setBusy(false)
    if (error) return toast(`Could not load transaction details: ${errText(error)}`)
    setRecord({ sale, items: data || [] })
    setModal('Transaction Details')
  }

  const openCustomerHistory = customer => {
    const sales = transactions.filter(t => t.customer_id === customer.customer_id)
    setRecord({ customer, sales })
    setModal('Customer History')
  }

  const openSupplierHistory = supplier => {
    const orders = purchaseOrders.filter(po => po.supplier_id === supplier.supplier_id)
    setRecord({ supplier, orders })
    setModal('Supplier Purchase History')
  }

  const saveSettings = () => run(async () => {
    requireOrg()
    const preferences = { ...settings.preferences, dark_mode: dark }
    const { error } = await supabase.rpc('save_clothing_settings', {
      p_company: settings.company || {},
      p_store: settings.store || {},
      p_preferences: preferences
    })
    if (error) throw error
  }, 'Settings saved to Supabase.')

  const markNotificationRead = async notification => {
    if (!notification.notification_id) return
    const { error } = await supabase.from('system_notifications')
      .update({ read_at: new Date().toISOString() }).eq('notification_id', notification.notification_id).eq('org_id', orgId)
    if (error) toast(`Could not update notification: ${errText(error)}`)
    else setNotifications(rows => rows.map(n => n.notification_id === notification.notification_id ? { ...n, read_at: new Date().toISOString() } : n))
  }

  const archiveSupplier = async supplier => {
    if (!isAdmin) return toast('Only an administrator can archive suppliers.')
    if (!window.confirm(`Deactivate ${supplier.supplier_name}? Existing purchase history will be preserved.`)) return
    const { error } = await supabase.rpc('save_clothing_supplier', {
      p_supplier_id: supplier.supplier_id, p_supplier_name: supplier.supplier_name,
      p_contact_person: supplier.contact_person || null, p_phone: supplier.phone || null,
      p_email: supplier.email || null, p_address: supplier.address || null,
      p_payment_terms: supplier.payment_terms || null, p_status: 'inactive'
    })
    if (error) toast(errText(error))
    else { toast('Supplier deactivated.'); await refreshAll() }
  }

  const deleteCustomer = async customer => {
    if (!isAdmin) return toast('Only an administrator can delete customer records.')
    if (!window.confirm(`Delete customer ${customer.full_name}? A customer with transaction history cannot be deleted; its record must be retained.`)) return
    const { error } = await supabase.rpc('delete_clothing_customer', { p_customer_id: customer.customer_id })
    if (error) toast(`Could not delete customer: ${errText(error)}`)
    else { toast('Customer deleted.'); await refreshAll() }
  }

  const filteredProducts = useMemo(() => products.filter(p => {
    const q = search.toLowerCase()
    const match = `${p.sku} ${p.product_name} ${p.category_id || ''} ${p.size || ''} ${p.color || ''}`.toLowerCase().includes(q)
    if (!match) return false
    if (tab === 'Active') return p.status === 'active'
    if (tab === 'Inactive') return ['inactive', 'discontinued'].includes(p.status)
    if (tab === 'Low stock') return p.inventory_status === 'Low stock'
    if (tab === 'Out of stock') return p.inventory_status === 'Out of stock'
    return true
  }), [products, search, tab])

  const stockTabProducts = products.filter(p => {
    const q = search.toLowerCase()
    const match = `${p.sku} ${p.product_name}`.toLowerCase().includes(q)
    if (!match) return false
    if (tab === 'Low Stock') return p.inventory_status === 'Low stock'
    if (tab === 'Out of Stock') return p.inventory_status === 'Out of stock'
    return true
  })

  const filteredTransactions = transactions.filter(t => `${t.transaction_id} ${t.customers?.full_name || ''} ${t.status} ${t.payments?.payment_method || ''}`.toLowerCase().includes(search.toLowerCase()))
  const filteredPurchases = purchaseOrders.filter(p => `${p.reference_number} ${p.suppliers?.supplier_name || ''} ${p.status}`.toLowerCase().includes(search.toLowerCase()))

  const latestActivity = auditLogs.length
    ? auditLogs.slice(0, 6)
    : notifications.slice(0, 6).map(n => ({ action: n.title, module: n.category || 'System', created_at: n.created_at }))
  const unreadNotifications = notifications.filter(n => !n.read_at)
  const derivedAlerts = [
    ...lowProducts.map(p => ({ title: `${p.product_name} is running low`, message: `${p.current_stock} unit(s) remaining; reorder point is ${p.reorder_level}.`, category: 'Inventory', entity_id: p.product_id, created_at: null })),
    ...outProducts.map(p => ({ title: `${p.product_name} is out of stock`, message: 'No available units are recorded in inventory.', category: 'Inventory', entity_id: p.product_id, created_at: null })),
  ]
  const persistentEntityIds = new Set(notifications.map(n => n.entity_id).filter(Boolean))
  const allNotifications = [...notifications, ...derivedAlerts.filter(n => !n.entity_id || !persistentEntityIds.has(n.entity_id))]

  const chartDays = useMemo(() => {
    const now = new Date()
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(now)
      day.setDate(now.getDate() - (6 - index))
      const label = day.toLocaleDateString('en-PH', { day: '2-digit', month: 'short' })
      const total = completedTransactions.filter(t => {
        const d = new Date(t.txn_datetime)
        return d.toDateString() === day.toDateString()
      }).reduce((sum, t) => sum + Number(t.total_amount || 0), 0)
      return { label, total }
    })
  }, [transactions])
  const maxChart = Math.max(...chartDays.map(d => d.total), 1)

  const supplierOptions = suppliers.filter(s => s.status !== 'inactive').map(s => ({ value: s.supplier_id, label: s.supplier_name }))
  const customerOptions = [{ value: '', label: 'Walk-in customer' }, ...customers.map(c => ({ value: c.customer_id, label: c.full_name }))]
  const productOptions = productsActive.map(p => ({ value: p.product_id, label: `${p.product_name} · ${p.sku} · ${number(p.current_stock)} in stock` }))
  const staffVisiblePages = new Set(['Dashboard', 'Products', 'Categories', 'Inventory', 'Customers', 'Sales / Orders', 'Notifications'])
  const visibleNav = isAdmin ? NAV : NAV.map(([group, items]) => [group, items.filter(([name]) => staffVisiblePages.has(name))]).filter(([, items]) => items.length)
  const canAccessPage = name => isAdmin || staffVisiblePages.has(name)
  useEffect(() => {
    if (!canAccessPage(page)) setPage('Dashboard')
  }, [page, isAdmin])

  const heading = (title, subtitle, actions = null) => <div className="page-heading">
    <div><h1>{title}</h1><p>{subtitle}</p></div>
    <div className="heading-actions">{actions}</div>
  </div>
  const searchbar = (placeholder = 'Search records...') => <div className="toolbar"><div className="searchbox"><Search size={16} /><input value={search} onChange={e => setSearch(e.target.value)} placeholder={placeholder} />{search && <button aria-label="Clear search" onClick={() => setSearch('')}><X size={14} /></button>}</div><Button kind="outline" onClick={refreshAll}>Refresh</Button></div>
  const actions = (children) => <div className="row-actions">{children}</div>
  const productRows = filteredProducts.map(p => ({
    key: p.product_id,
    cells: [
      <div className="product-cell"><b>{p.product_name}</b></div>,
      p.sku,
      categories.find(c => c.category_id === p.category_id)?.category_name || 'Uncategorized',
      `${p.size || '—'} / ${p.color || '—'}`,
      <span className="right">{money(p.selling_price)}</span>,
      <span className="right strong">{number(p.current_stock)}</span>,
      <Badge>{p.inventory_status}</Badge>,
      actions(<>{isAdmin && <><button className="text-action" onClick={() => openModal('Edit Product', { ...p, initial_stock: 0 })}>Edit</button><button className="text-action danger-text" onClick={() => archiveProduct(p)}>Archive</button></>}</>)
    ]
  }))

  const dashboardPage = () => <>
    {heading('Dashboard', 'Live overview based on records in your P Retail Clothing Supabase workspace.', <>
      <SelectField label="" value={period} onChange={setPeriod} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'all', label: 'All time' }]} />
      <Button kind="outline" onClick={() => exportCSV('pretail-dashboard.csv', [['Metric', 'Value'], ['Sales', salesTotal], ['Transactions', transactions.length], ['SKUs/Variants', products.length], ['Product listings', productListings], ['Unique products', uniqueProducts], ['Customers', customers.length], ['Stock units', totalStock]])}>Export</Button>
    </>)}
    <div className="metrics six">
      <Kpi label="Completed Sales" value={money(dashTrend.curTotal)} sub="vs previous period" cur={dashTrend.curTotal} prev={dashTrend.prevTotal} spark={dashTrend.cur.map(b => b.value)} />
      <Kpi label="Completed Orders" value={number(dashTrend.curOrders)} sub="vs previous period" cur={dashTrend.curOrders} prev={dashTrend.prevOrders} spark={dashTrend.cur.map(b => b.orders)} />
      <Metric label="Active SKUs/Variants" value={number(productsActive.length)} sub={`${number(productListings)} product listings · ${number(uniqueProducts)} unique products`} />
      <Metric label="Customers" value={number(customers.length)} sub="Organization records" />
      <Metric label="Low Stock" value={number(lowProducts.length)} sub="At or below reorder level" tone="amber" />
      <Metric label="Out of Stock" value={number(outProducts.length)} sub="Requires replenishment" tone="red" />
    </div>
    <div className="dash-grid">
      {trendPanel(dashTrend, periodLabel)}
      <section className="panel"><div className="panel-head"><div><h3>Inventory health</h3><p>Current stock status</p></div><button className="text-action" onClick={() => setPage('Inventory')}>Open inventory →</button></div>
        <Donut data={stockMix} fmt={number} label="Products" />
        <div className="bottom-note">Total stock value at cost: <b>{money(costValue)}</b> · Units on hand: <b>{number(totalStock)}</b></div>
      </section>
    </div>
    <div className="dash-grid even"><section className="panel"><div className="panel-head"><div><h3>Top products</h3><p>By units sold · {periodLabel}</p></div></div><HBars data={topProducts.slice(0, 6).map(p => ({ label: p.name, value: p.quantity, sub: money(p.sales) }))} fmt={n => `${number(n)} sold`} /></section>
      <section className="panel"><div className="panel-head"><div><h3>Sales by category</h3><p>Net sales · {periodLabel}</p></div></div><Donut data={categoryMix} label="Net sales" /></section>
    </div>
    <div className="three-grid">
      <section className="panel"><div className="panel-head"><h3>Recent transactions</h3><button className="text-action" onClick={() => setPage('Sales / Orders')}>View all →</button></div>
        <MiniTable headers={['Customer', 'Amount', 'Status']} rows={transactions.slice(0, 5).map(t => [t.customers?.full_name || 'Walk-in', money(t.total_amount), <Badge>{t.status}</Badge>])} /></section>
      <section className="panel"><div className="panel-head"><h3>Low-stock products</h3><button className="text-action" onClick={() => { setPage('Inventory'); setTab('Low Stock') }}>View all →</button></div>
        <MiniTable headers={['Product', 'Stock', 'Reorder']} rows={lowProducts.slice(0, 5).map(p => [p.product_name, p.current_stock, p.reorder_level])} /></section>
      <section className="panel"><div className="panel-head"><h3>Recent activity</h3><button className="text-action" onClick={() => setPage(canAccessPage('Data Management') ? 'Data Management' : 'Dashboard')}>Audit logs →</button></div>
        <MiniTable headers={['Action', 'Module', 'Date']} rows={latestActivity.slice(0, 5).map(a => [a.action, a.module, shortDate(a.created_at)])} /></section>
    </div>
    {loadError && <div className="inline-warning">Some data sources could not be loaded: {loadError}</div>}
  </>

  const productsPage = () => <>
    {heading('Products', 'Manage products, clothing variants, supplier references, and prices.', <>
      <Button kind="outline" onClick={() => exportCSV('pretail-products.csv', [['SKU', 'Product', 'Category', 'Size', 'Color', 'Cost', 'Selling price', 'Stock', 'Reorder level', 'Status'], ...products.map(p => [p.sku, p.product_name, categories.find(c => c.category_id === p.category_id)?.category_name, p.size, p.color, p.cost_price, p.selling_price, p.current_stock, p.reorder_level, p.status])])}>Export</Button>
      {isAdmin && <Button onClick={() => openModal('Add Product')}>Add Product</Button>}
    </>)}
    <div className="metrics six"><Metric label="All SKUs/Variants" value={number(products.length)} sub="Including inactive records" /><Metric label="Active SKUs/Variants" value={number(productsActive.length)} sub="Size/color items you can sell" /><Metric label="Product Listings" value={number(productListings)} sub="Name + color, one card per color in the store" /><Metric label="Unique Products" value={number(uniqueProducts)} sub="Distinct product names" /><Metric label="Low stock" value={lowProducts.length} sub="Reorder recommended" tone="amber" /><Metric label="Out of stock" value={outProducts.length} sub="Replenishment needed" tone="red" /></div>
    <div className="panel"><div className="tabs">{['All', 'Active', 'Inactive', 'Low stock', 'Out of stock'].map(t => <button className={tab === t ? 'active' : ''} key={t} onClick={() => setTab(t)}>{t}</button>)}</div>{searchbar('Search by product, SKU, size, or color...')}
      <DataTable headers={['Product', 'SKU', 'Category', 'Variant', 'Selling price', 'Stock', 'Status', 'Actions']} rows={productRows} empty="No products match this filter." />
    </div>
  </>

  const categoriesPage = () => <>
    {heading('Categories', 'Organize clothing products into reusable catalog categories.', isAdmin && <Button onClick={() => openModal('Add Category')}>Add Category</Button>)}
    <div className="metrics three"><Metric label="Categories" value={categories.length} sub="Organization categories" /><Metric label="Assigned products" value={products.filter(p => p.category_id).length} sub="Products linked to a category" /><Metric label="Uncategorized" value={products.filter(p => !p.category_id).length} sub="Products needing classification" tone="amber" /></div>
    <div className="panel">{searchbar('Search category...')}
      <DataTable headers={['Category', 'Products', 'Description', 'Status', 'Actions']} rows={categories.filter(c => `${c.category_name} ${c.description || ''}`.toLowerCase().includes(search.toLowerCase())).map(c => ({
        key: c.category_id, cells: [<b>{c.category_name}</b>, products.filter(p => p.category_id === c.category_id).length, c.description || '—', <Badge>{c.status || 'active'}</Badge>,
          isAdmin ? actions(<button className="text-action" onClick={() => openModal('Edit Category', c)}>Edit</button>) : '—']
      }))} />
    </div>
  </>

  const inventoryPage = () => <>
    {heading('Inventory', 'Monitor live stock balances, reorder points, and movement history.', <>
      <Button kind="outline" onClick={() => setTab('Inventory History')}>History</Button>
      <Button kind="outline" onClick={() => openModal('Stock Adjustment')}>Adjust Stock</Button>
      <Button kind="outline" onClick={() => openModal('Stock Out')}>Stock Out</Button>
      <Button onClick={() => openModal('Stock In')}>Stock In</Button>
    </>)}
    <div className="metrics four"><Metric label="Current stock" value={number(totalStock)} sub="Units on hand" /><Metric label="Low stock" value={lowProducts.length} sub="At or below reorder level" tone="amber" /><Metric label="Out of stock" value={outProducts.length} sub="Replenishment required" tone="red" /><Metric label="Inventory cost value" value={money(costValue)} sub="Current stock × cost price" /></div>
    <div className="panel"><div className="tabs">{['Current Stock', 'Low Stock', 'Out of Stock', 'Inventory History'].map(t => <button className={tab === t ? 'active' : ''} key={t} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === 'Inventory History'
        ? <DataTable headers={['Date', 'Product', 'SKU', 'Movement', 'Quantity', 'Reason', 'Reference']} rows={stockHistory.map(m => ({ key: m.adjustment_id, cells: [dateTime(m.adjustment_date), m.products?.product_name || '—', m.products?.sku || '—', m.adjustment_type === 'increase' ? 'Stock In' : 'Stock Out', m.quantity, m.reason || '—', m.reference || '—'] }))} empty="No inventory movements have been recorded." />
        : <>{searchbar('Search product or SKU...')}<DataTable headers={['Product', 'SKU', 'Size / Color', 'Stock', 'Reorder level', 'Stock value', 'Status', 'Action']} rows={stockTabProducts.map(p => ({ key: p.product_id, cells: [p.product_name, p.sku, `${p.size || '—'} / ${p.color || '—'}`, p.current_stock, p.reorder_level, money(p.cost_price * p.current_stock), <Badge>{p.inventory_status}</Badge>, <button className="text-action" onClick={() => { setForm({ product_id: p.product_id }); setModal('Stock In') }}>Receive stock</button>] }))} /> </>}
    </div>
  </>

  const suppliersPage = () => <>
    {heading('Suppliers', 'Maintain supplier contacts and purchasing relationships.', <>
      <Button kind="outline" onClick={() => exportCSV('pretail-suppliers.csv', [['Supplier', 'Contact', 'Phone', 'Email', 'Payment terms', 'Status'], ...suppliers.map(s => [s.supplier_name, s.contact_person, s.phone, s.email, s.payment_terms, s.status])])}>Export</Button>
      {isAdmin && <Button onClick={() => openModal('Add Supplier')}>Add Supplier</Button>}
    </>)}
    <div className="panel">{searchbar('Search supplier, contact, email, or phone...')}
      <DataTable headers={['Supplier', 'Contact person', 'Phone', 'Email', 'Payment terms', 'Status', 'Actions']} rows={suppliers.filter(s => `${s.supplier_name} ${s.contact_person || ''} ${s.email || ''} ${s.phone || ''}`.toLowerCase().includes(search.toLowerCase())).map(s => ({
        key: s.supplier_id, cells: [<b>{s.supplier_name}</b>, s.contact_person || '—', s.phone || '—', s.email || '—', s.payment_terms || '—', <Badge>{s.status}</Badge>,
          isAdmin ? actions(<><button className="text-action" onClick={() => openSupplierHistory(s)}>History</button><button className="text-action" onClick={() => openModal('Edit Supplier', s)}>Edit</button>{s.status !== 'inactive' && <button className="text-action danger-text" onClick={() => archiveSupplier(s)}>Deactivate</button>}</>) : '—']
      }))} empty="No suppliers have been added yet." />
    </div>
  </>

  const customersPage = () => <>
    {heading('Customers', 'Maintain customer records and customer segments.', <>
      <Button kind="outline" onClick={() => exportCSV('pretail-customers.csv', [['Name', 'Email', 'Phone', 'Segment', 'Registered'], ...customers.map(c => [c.full_name, c.email, c.phone, c.segment, c.registration_date])])}>Export</Button>
      <Button onClick={() => openModal('Add Customer')}>Add Customer</Button>
    </>)}
    <div className="metrics three"><Metric label="Total customers" value={customers.length} sub="Organization records" /><Metric label="Customer segments" value={new Set(customers.map(c => c.segment).filter(Boolean)).size} sub="Distinct segments" /><Metric label="Completed sales" value={money(salesTotal)} sub="Across all completed transactions" /></div>
    <div className="panel">{searchbar('Search customer, email, or phone...')}
      <DataTable headers={['Customer', 'Email', 'Phone', 'Segment', 'Registered', 'Actions']} rows={customers.filter(c => `${c.full_name} ${c.email || ''} ${c.phone || ''}`.toLowerCase().includes(search.toLowerCase())).map(c => ({
        key: c.customer_id, cells: [<b>{c.full_name}</b>, c.email || '—', c.phone || '—', <Badge>{c.segment || 'Regular'}</Badge>, shortDate(c.registration_date),
          actions(<><button className="text-action" onClick={() => openCustomerHistory(c)}>History</button><button className="text-action" onClick={() => openModal('Edit Customer', c)}>Edit</button>{isAdmin && <button className="text-action danger-text" onClick={() => deleteCustomer(c)}>Delete</button>}</>)]
      }))} empty="No customer records found." />
    </div>
  </>

  const purchasingPage = () => <>
    {heading('Purchasing', 'Create purchase orders and receive supplier deliveries into inventory.', <>
      <Button kind="outline" onClick={() => exportCSV('pretail-purchase-orders.csv', [['Reference', 'Supplier', 'Date', 'Expected', 'Total cost', 'Status'], ...purchaseOrders.map(p => [p.reference_number, p.suppliers?.supplier_name, p.purchase_date, p.expected_date, p.total_cost, p.status])])}>Export</Button>
      {isAdmin && <Button onClick={() => openModal('Create Purchase Order')}>Create Purchase Order</Button>}
    </>)}
    <div className="metrics four"><Metric label="Purchase orders" value={purchaseOrders.length} sub="All recorded orders" /><Metric label="Awaiting receiving" value={purchaseOrders.filter(p => !['received', 'cancelled'].includes(String(p.status).toLowerCase())).length} sub="Open purchase orders" tone="amber" /><Metric label="Received" value={purchaseOrders.filter(p => String(p.status).toLowerCase() === 'received').length} sub="Completed receiving" /><Metric label="Purchase value" value={money(purchaseOrders.reduce((a, p) => a + Number(p.total_cost || 0), 0))} sub="Recorded purchase cost" /></div>
    <div className="panel">{searchbar('Search reference or supplier...')}
      <DataTable headers={['Reference', 'Supplier', 'Order date', 'Expected date', 'Items', 'Total cost', 'Status', 'Actions']} rows={filteredPurchases.map(p => ({
        key: p.purchase_id,
        cells: [<b>{p.reference_number || String(p.purchase_id).slice(0, 8)}</b>, p.suppliers?.supplier_name || '—', shortDate(p.purchase_date), shortDate(p.expected_date), p.purchase_items?.length || 0, money(p.total_cost), <Badge>{p.status}</Badge>,
          actions(<><button className="text-action" onClick={() => { setRecord({ purchase: p }); setModal('Purchase Details') }}>View</button>{!['received', 'cancelled'].includes(String(p.status).toLowerCase()) && <button className="text-action" disabled={busy} onClick={() => receivePurchase(p)}>Receive</button>}{isAdmin && !['received', 'cancelled'].includes(String(p.status).toLowerCase()) && <button className="text-action danger-text" disabled={busy} onClick={() => cancelPurchase(p)}>Cancel</button>}</>)]
      }))} empty="No purchase orders have been created." />
    </div>
  </>

  const salesPage = () => <>
    {heading('Sales / Orders', 'Record sales, capture payment status, and track transaction history.', <>
      <Button kind="outline" onClick={() => exportCSV('pretail-sales.csv', [['Transaction', 'Customer', 'Date', 'Subtotal', 'Discount', 'Total', 'Payment', 'Payment status', 'Transaction status'], ...transactions.map(t => [t.transaction_id, t.customers?.full_name || 'Walk-in', t.txn_datetime, t.subtotal, t.discount, t.total_amount, t.payments?.payment_method, t.payments?.payment_status, t.status])])}>Export</Button>
      <Button onClick={() => openModal('Create Sale')}>New Sale</Button>
    </>)}
    <div className="metrics four"><Metric label="Completed sales" value={money(salesTotal)} sub="Paid / completed transactions" /><Metric label="Transactions" value={transactions.length} sub="All transaction records" /><Metric label="Pending" value={pendingTransactions.length} sub="Awaiting completion" tone="amber" /><Metric label="Unpaid / pending payments" value={unpaid.length} sub="Payment follow-up" tone="red" /></div>
    <div className="panel">{searchbar('Search transaction, customer, or status...')}
      <DataTable headers={['Transaction', 'Customer', 'Date', 'Subtotal', 'Discount', 'Total', 'Payment', 'Status', 'Actions']} rows={filteredTransactions.map(t => ({
        key: t.transaction_id,
        cells: [<b>{String(t.transaction_id).slice(0, 8)}</b>, t.customers?.full_name || 'Walk-in', dateTime(t.txn_datetime), money(t.subtotal), money(t.discount), money(t.total_amount), t.payments?.payment_method || '—', <Badge>{t.status}</Badge>,
          actions(<><button className="text-action" onClick={() => openTransaction(t)}>View</button>{String(t.status).toLowerCase() === 'pending' && <><button className="text-action" disabled={busy} onClick={() => openModal('Record Payment', t)}>Record payment</button><button className="text-action danger-text" disabled={busy} onClick={() => cancelSale(t)}>Cancel</button></>}{isAdmin && isPaid(t.status) && <button className="text-action danger-text" disabled={busy} onClick={() => refundSale(t)}>Refund</button>}</>)]
      }))} empty="No sales transactions have been recorded." />
    </div>
  </>

  const reportRows = transactionItems.filter(item => {
    const tx = item.transactions || {}
    const d = new Date(tx.txn_datetime)
    if (dateFrom && d < new Date(`${dateFrom}T00:00:00`)) return false
    if (dateTo && d > new Date(`${dateTo}T23:59:59.999`)) return false
    if (!dateFrom && !dateTo && period !== 'all') {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - Number(period))
      if (d < cutoff) return false
    }
    return isPaid(tx.status)
  })
  const topProducts = Object.values(reportRows.reduce((map, item) => {
    const id = item.product_id
    if (!map[id]) map[id] = { name: item.products?.product_name || item.products?.sku || 'Unknown product', quantity: 0, sales: 0 }
    map[id].quantity += Number(item.quantity || 0)
    const tx = item.transactions || {}
    const grossLine = Number(item.subtotal || 0)
    const transactionSubtotal = Number(tx.subtotal || 0)
    const transactionDiscount = Number(tx.discount || 0)
    const allocatedDiscount = transactionSubtotal > 0 ? grossLine * transactionDiscount / transactionSubtotal : 0
    map[id].sales += Math.max(0, grossLine - allocatedDiscount)
    return map
  }, {})).sort((a, b) => b.quantity - a.quantity).slice(0, 8)
  const reportPurchaseOrders = purchaseOrders.filter(po => {
    const key = String(po.purchase_date || '').slice(0, 10)
    if (!key) return false
    if (dateFrom && key < dateFrom) return false
    if (dateTo && key > dateTo) return false
    if (!dateFrom && !dateTo && period !== 'all') {
      const cutoff = new Date()
      cutoff.setDate(cutoff.getDate() - Number(period))
      if (key < localDateKey(cutoff)) return false
    }
    return true
  })
  const receivedPurchaseValue = reportPurchaseOrders.filter(po => String(po.status).toLowerCase() === 'received').reduce((sum, po) => sum + Number(po.total_cost || 0), 0)
  const openPurchaseValue = reportPurchaseOrders.filter(po => !['received', 'cancelled'].includes(String(po.status).toLowerCase())).reduce((sum, po) => sum + Number(po.total_cost || 0), 0)
  const supplierPurchaseSummary = Object.values(reportPurchaseOrders.reduce((map, po) => {
    const supplierName = po.suppliers?.supplier_name || 'Unassigned supplier'
    if (!map[supplierName]) map[supplierName] = { name: supplierName, orders: 0, received: 0, value: 0 }
    map[supplierName].orders += 1
    if (String(po.status).toLowerCase() === 'received') map[supplierName].received += 1
    map[supplierName].value += Number(po.total_cost || 0)
    return map
  }, {})).sort((a, b) => b.value - a.value)
  const stockInUnits = stockHistory.filter(item => item.adjustment_type === 'increase').reduce((sum, item) => sum + Number(item.quantity || 0), 0)
  const stockOutUnits = stockHistory.filter(item => item.adjustment_type === 'decrease').reduce((sum, item) => sum + Number(item.quantity || 0), 0)

  const lineNet = item => { const tx = item.transactions || {}; const g = Number(item.subtotal || 0), st = Number(tx.subtotal || 0), d = Number(tx.discount || 0); return Math.max(0, g - (st > 0 ? g * d / st : 0)) }
  const trendDays = period === 'all' ? null : Number(period)
  const periodLabel = period === 'all' ? 'All time' : `Last ${period} days`
  const rangeLabel = dateFrom || dateTo ? `${dateFrom || 'Start'} → ${dateTo || 'Today'}` : periodLabel
  const dashTrend = buildTrend(completedTransactions, { days: trendDays })
  const reportTrend = buildTrend(completedTransactions, { days: dateFrom || dateTo ? null : trendDays, from: dateFrom, to: dateTo })
  const stockMix = [
    { label: 'In stock', value: products.filter(p => p.inventory_status === 'In stock').length, color: '#22b07d' },
    { label: 'Low stock', value: lowProducts.length, color: '#f0a93b' },
    { label: 'Out of stock', value: outProducts.length, color: '#e5645c' },
  ].filter(d => d.value > 0)
  const prodCat = new Map(products.map(p => [p.product_id, p.category_id]))
  const catName = id => categories.find(c => c.category_id === id)?.category_name || 'Uncategorized'
  const categoryMix = groupSum(reportRows, i => catName(prodCat.get(i.product_id)), lineNet, 6)
  const cap = t => String(t).replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
  const paymentMix = groupSum(salesPeriod, t => { const pay = Array.isArray(t.payments) ? t.payments[0] : t.payments; return cap(pay?.payment_method || 'Unrecorded') }, t => t.total_amount, 6)
  const weekdayMix = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(label => ({ label, value: 0 }))
  salesPeriod.forEach(t => { weekdayMix[(new Date(t.txn_datetime).getDay() + 6) % 7].value += Number(t.total_amount || 0) })
  const isRev = trendMetric === 'value'
  const trendPanel = (trend, sub) => {
    const peak = trend.cur.reduce((b, d) => d[trendMetric] > b[trendMetric] ? d : b, trend.cur[0] || { title: '—', value: 0, orders: 0 })
    const total = isRev ? trend.curTotal : trend.curOrders, before = isRev ? trend.prevTotal : trend.prevOrders
    return <section className="panel sales-panel"><div className="panel-head"><div><h3>Sales trend</h3><p>{sub} · completed sales{trend.prev ? ' vs previous period' : ''}</p></div>
      <Seg value={trendMetric} onChange={setTrendMetric} options={[['value', 'Revenue'], ['orders', 'Orders']]} /></div>
      <AreaChart data={trend.cur.map(b => ({ label: b.label, title: b.title, value: b[trendMetric] }))} prev={trend.prev && trend.prev.map(b => ({ value: b[trendMetric] }))} fmt={isRev ? money : number} axisFmt={isRev ? pesoCompact : undefined} />
      <div className="chart-foot"><span>Total <b>{isRev ? money(total) : number(total)}</b> <Delta cur={total} prev={before} /></span>{peak && peak[trendMetric] > 0 && <span>Peak <b>{peak.title}</b> · {isRev ? money(peak.value) : `${number(peak.orders)} orders`}</span>}</div>
    </section>
  }

  const reportsPage = () => <>
    {heading('Reports', 'Review live sales and inventory performance from recorded Supabase data.', <>
      <Button onClick={() => exportCSV('pretail-sales-report.csv', [['Product', 'Units sold', 'Net sales after allocated order discount'], ...topProducts.map(p => [p.name, p.quantity, p.sales]), [], ['Transaction', 'Date', 'Customer', 'Subtotal', 'Discount', 'Net total', 'Status'], ...salesPeriod.map(t => [t.transaction_id, t.txn_datetime, t.customers?.full_name || 'Walk-in', t.subtotal, t.discount, t.total_amount, t.status])])}>Export report</Button>
    </>)}
    <div className="filter-strip"><span>Date range</span><SelectField label="Period" value={period} onChange={setPeriod} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' }, { value: 'all', label: 'All time' }]} /><label className="inline-date">From <input type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)} /></label><label className="inline-date">To <input type="date" value={dateTo} onChange={e => setDateTo(e.target.value)} /></label><button className="text-action" onClick={() => { setDateFrom(''); setDateTo('') }}>Clear dates</button></div>
    <div className="metrics four"><Metric label="Net sales" value={money(periodSales)} sub="Completed sales in selected period" /><Metric label="Completed transactions" value={salesPeriod.length} sub="Paid / completed" /><Metric label="Average order value" value={money(salesPeriod.length ? periodSales / salesPeriod.length : 0)} sub="Net sales ÷ completed orders" /><Metric label="Current inventory value" value={money(costValue)} sub="Stock × current cost price" /></div>
    <div className="metrics four"><Metric label="Received purchases" value={money(receivedPurchaseValue)} sub="Received supplier orders in period" /><Metric label="Open purchase orders" value={money(openPurchaseValue)} sub="Awaiting receiving" tone="amber" /><Metric label="Increase movements" value={number(stockInUnits)} sub="Recorded increases · includes reversals" /><Metric label="Decrease movements" value={number(stockOutUnits)} sub="Recorded decreases · all history loaded" tone="red" /></div>
    {trendPanel(reportTrend, rangeLabel)}
    <div className="dash-grid even"><section className="panel"><div className="panel-head"><div><h3>Sales by category</h3><p>Net sales after allocated discount</p></div></div><Donut data={categoryMix} label="Net sales" /></section>
      <section className="panel"><div className="panel-head"><div><h3>Payment methods</h3><p>Completed sales by method</p></div></div><Donut data={paymentMix} label="Collected" /></section></div>
    <div className="dash-grid even"><section className="panel"><div className="panel-head"><div><h3>Top products</h3><p>By units sold</p></div></div><HBars data={topProducts.map(p => ({ label: p.name, value: p.quantity, sub: money(p.sales) }))} fmt={n => `${number(n)} sold`} /></section>
      <section className="panel"><div className="panel-head"><div><h3>Sales by weekday</h3><p>Shows your busiest days</p></div></div><HBars data={weekdayMix} fmt={pesoCompact} /></section></div>
    <div className="dash-grid"><section className="panel"><div className="panel-head"><div><h3>Top selling products</h3><p>Based on completed transaction items and selected date range</p></div></div><DataTable headers={['Product', 'Units sold', 'Net sales']} rows={topProducts.map(p => ({ cells: [p.name, number(p.quantity), money(p.sales)] }))} empty="No transaction item data is available for this period." /></section>
      <section className="panel"><div className="panel-head"><div><h3>Stock health</h3><p>Current inventory</p></div></div><div className="health"><div><span>In stock</span><b>{products.filter(p => p.inventory_status === 'In stock').length}</b></div><div><span>Low stock</span><b>{lowProducts.length}</b></div><div><span>Out of stock</span><b>{outProducts.length}</b></div></div></section></div>
    <div className="panel"><div className="panel-head"><div><h3>Supplier purchasing summary</h3><p>Purchase orders created in the selected date range</p></div></div><DataTable headers={['Supplier', 'Orders', 'Received orders', 'Order value']} rows={supplierPurchaseSummary.map(s => ({ key: s.name, cells: [s.name, s.orders, s.received, money(s.value)] }))} empty="No purchase orders exist in the selected date range." /></div>
    <div className="panel"><h3>Transaction summary</h3><DataTable headers={['Transaction', 'Date', 'Customer', 'Net sales', 'Status']} rows={salesPeriod.map(t => ({ key: t.transaction_id, cells: [String(t.transaction_id).slice(0, 8), shortDate(t.txn_datetime), t.customers?.full_name || 'Walk-in', money(t.total_amount), <Badge>{t.status}</Badge>] }))} empty="No completed sales in the selected range." /></div>
  </>

  const dataPage = () => <>
    {heading('Data Management', 'Review key operational datasets and inspect the system audit trail.', <>
      {isAdmin && <Button kind="outline" onClick={() => exportCSV('pretail-audit-log.csv', [['Date', 'User ID', 'Action', 'Module', 'Entity ID', 'Details'], ...auditLogs.map(a => [a.created_at, a.user_id, a.action, a.module, a.entity_id, JSON.stringify(a.details || {})])])}>Export audit log</Button>}
    </>)}
    <div className="metrics four"><Metric label="Products" value={products.length} sub="Catalog records" /><Metric label="Customers" value={customers.length} sub="Customer records" /><Metric label="Transactions" value={transactions.length} sub="Transaction records" /><Metric label="Audit events" value={auditLogs.length} sub="Latest accessible events" /></div>
    <div className="panel"><div className="panel-head"><div><h3>Operational data inventory</h3><p>Counts loaded from the current organization</p></div></div><DataTable headers={['Dataset', 'Records', 'Status']} rows={[
      ['Products', products.length, <Badge>Available</Badge>], ['Categories', categories.length, <Badge>Available</Badge>], ['Suppliers', suppliers.length, <Badge>Available</Badge>], ['Customers', customers.length, <Badge>Available</Badge>], ['Inventory movements', stockHistory.length, <Badge>Available</Badge>], ['Purchase orders', purchaseOrders.length, <Badge>Available</Badge>], ['Transactions', transactions.length, <Badge>Available</Badge>], ['Notifications', notifications.length, <Badge>{notificationsAvailable ? 'Available' : 'Migration required'}</Badge>]
        ].map((row, i) => ({ key: i, cells: row }))} /></div>
    <div className="panel"><div className="panel-head"><div><h3>Audit log</h3><p>Recent system actions recorded by users and database workflows</p></div></div>
      {!isAdmin && <div className="inline-warning">Audit log visibility is restricted to administrators by database policy.</div>}
      {isAdmin && <DataTable headers={['Date', 'User ID', 'Action', 'Module', 'Entity', 'Details']} rows={auditLogs.filter(a => `${a.action} ${a.module} ${a.user_id}`.toLowerCase().includes(search.toLowerCase())).map(a => ({ key: a.log_id, cells: [dateTime(a.created_at), String(a.user_id || '').slice(0, 8), a.action, a.module, String(a.entity_id || '—').slice(0, 8), JSON.stringify(a.details || {}).slice(0, 110)] }))} empty="No audit entries are available under the current RLS permissions." />}
    </div>
  </>

  const notificationsPage = () => <>
    {heading('Notifications', 'Low-stock alerts and operational events for this organization.', <Button kind="outline" onClick={refreshAll}>Refresh</Button>)}
    {!notificationsAvailable && <div className="inline-warning">Persistent notifications are not available yet. Run migration 003_clothing_business_workflows.sql; live low-stock alerts are still shown below.</div>}
    <div className="panel"><div className="panel-head"><h3>Alerts and activity</h3><span className="muted">{unreadNotifications.length} unread</span></div>
      {(allNotifications.length ? allNotifications : auditLogs.slice(0, 20).map(a => ({ title: a.action, message: `${a.module} · ${JSON.stringify(a.details || {})}`, category: a.module, created_at: a.created_at, read_at: true }))).map((n, i) =>
        <div className="notification-row" key={n.notification_id || i}>{!n.read_at && <span className="unread-dot" aria-label="Unread" />}<div><b>{n.title}</b><p>{n.message}</p><small>{n.category || 'System'}</small></div><time>{dateTime(n.created_at)}</time>
          {!n.read_at && n.notification_id && <button className="text-action" onClick={() => markNotificationRead(n)}>Mark read</button>}
        </div>)}
      {!allNotifications.length && <div className="empty">No notifications or alerts are currently available.</div>}
    </div>
  </>

  const settingsPage = () => <>
    {heading('Company & Store Settings', 'Maintain organization preferences stored in Supabase.', <Button onClick={saveSettings} disabled={busy || !isAdmin}>Save Settings</Button>)}
    {!isAdmin && <div className="inline-warning">Settings changes should be made by an administrator.</div>}
    <div className="settings-grid">
      <section className="panel"><h3>Company Profile</h3><p className="muted">Company details stored under the organization settings record.</p>
        <Field label="Company name" value={settings.company.name || authProfile?.organizations?.org_name || ''} onChange={v => setSettings(s => ({ ...s, company: { ...s.company, name: v } }))} disabled={!isAdmin} />
        <Field label="Contact number" value={settings.company.phone || ''} onChange={v => setSettings(s => ({ ...s, company: { ...s.company, phone: v } }))} disabled={!isAdmin} />
        <Field label="Company email" type="email" value={settings.company.email || ''} onChange={v => setSettings(s => ({ ...s, company: { ...s.company, email: v } }))} disabled={!isAdmin} />
        <Field label="Address" value={settings.company.address || ''} onChange={v => setSettings(s => ({ ...s, company: { ...s.company, address: v } }))} disabled={!isAdmin} />
      </section>
      <section className="panel"><h3>Store Information</h3><p className="muted">Store details used in operational records and receipts.</p>
        <Field label="Store name" value={settings.store.name || ''} onChange={v => setSettings(s => ({ ...s, store: { ...s.store, name: v } }))} disabled={!isAdmin} />
        <Field label="Store address" value={settings.store.address || ''} onChange={v => setSettings(s => ({ ...s, store: { ...s.store, address: v } }))} disabled={!isAdmin} />
        <Field label="Business hours" value={settings.store.business_hours || ''} onChange={v => setSettings(s => ({ ...s, store: { ...s.store, business_hours: v } }))} disabled={!isAdmin} />
        <SelectField label="Currency" value={settings.store.currency || 'PHP'} onChange={v => setSettings(s => ({ ...s, store: { ...s.store, currency: v } }))} disabled={!isAdmin} options={[{ value: 'PHP', label: 'Philippine Peso (PHP)' }]} />
      </section>
    </div>
    <div className="panel appearance"><div><h3>Appearance</h3><p className="muted">Theme preference for this workspace.</p></div>
      <label className="toggle-label">Dark interface <input type="checkbox" checked={dark} onChange={e => chooseDark(e.target.checked)} /></label>
    </div>
  </>

  const modalContent = () => {
    if (modal === 'Add Product' || modal === 'Edit Product') return <div className="form-grid">
      <Field label="SKU" required value={form.sku} onChange={v => updateForm('sku', v)} placeholder="PRC-TEE-001" disabled={!isAdmin} />
      <Field label="Product name" required value={form.product_name} onChange={v => updateForm('product_name', v)} placeholder="Product name" disabled={!isAdmin} />
      <SelectField label="Category" value={form.category_id || ''} onChange={v => updateForm('category_id', v)} options={[{ value: '', label: 'Uncategorized' }, ...categories.map(c => ({ value: c.category_id, label: c.category_name }))]} disabled={!isAdmin} />
      <SelectField label="Preferred supplier" value={form.supplier_id || ''} onChange={v => updateForm('supplier_id', v)} options={[{ value: '', label: 'No preferred supplier' }, ...supplierOptions]} disabled={!isAdmin} />
      <Field label="Size" value={form.size || ''} onChange={v => updateForm('size', v)} placeholder="S / M / L / XL" disabled={!isAdmin} />
      <Field label="Color" value={form.color || ''} onChange={v => updateForm('color', v)} placeholder="Color" disabled={!isAdmin} />
      <Field label="Cost price (₱)" type="number" min="0" step="0.01" value={form.cost_price ?? ''} onChange={v => updateForm('cost_price', v)} disabled={!isAdmin} />
      <Field label="Selling price (₱)" type="number" min="0" step="0.01" value={form.selling_price ?? ''} onChange={v => updateForm('selling_price', v)} disabled={!isAdmin} />
      <Field label="Reorder level" type="number" min="0" step="1" value={form.reorder_level ?? 10} onChange={v => updateForm('reorder_level', v)} disabled={!isAdmin} />
      {record ? <Field label="Current stock (managed in Inventory)" value={record.current_stock} disabled /> : <Field label="Opening stock" type="number" min="0" step="1" value={form.initial_stock ?? 0} onChange={v => updateForm('initial_stock', v)} disabled={!isAdmin} />}
      <SelectField label="Status" value={form.status || 'active'} onChange={v => updateForm('status', v)} disabled={!isAdmin} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
      <div className="field"><span>Description</span><textarea rows="2" value={form.description || ''} onChange={e => updateForm('description', e.target.value)} disabled={!isAdmin} /></div>
      {record && <div className="field full-width"><small className="muted">Editing product information will not replace its current inventory balance. Use Stock In, Stock Out, or Purchase Receiving for quantity changes.</small></div>}
    </div>
    if (modal === 'Add Category' || modal === 'Edit Category') return <div className="form-grid">
      <Field label="Category name" required value={form.category_name || ''} onChange={v => updateForm('category_name', v)} disabled={!isAdmin} />
      <SelectField label="Status" value={form.status || 'active'} onChange={v => updateForm('status', v)} disabled={!isAdmin} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
      <div className="field full-width"><Field label="Description" value={form.description || ''} onChange={v => updateForm('description', v)} disabled={!isAdmin} /></div>
    </div>
    if (modal === 'Add Supplier' || modal === 'Edit Supplier') return <div className="form-grid">
      <Field label="Supplier name" required value={form.supplier_name || ''} onChange={v => updateForm('supplier_name', v)} disabled={!isAdmin} />
      <Field label="Contact person" value={form.contact_person || ''} onChange={v => updateForm('contact_person', v)} disabled={!isAdmin} />
      <Field label="Email" type="email" value={form.email || ''} onChange={v => updateForm('email', v)} disabled={!isAdmin} />
      <Field label="Phone" value={form.phone || ''} onChange={v => updateForm('phone', v)} disabled={!isAdmin} />
      <Field label="Payment terms" value={form.payment_terms || ''} onChange={v => updateForm('payment_terms', v)} disabled={!isAdmin} />
      <SelectField label="Status" value={form.status || 'active'} onChange={v => updateForm('status', v)} disabled={!isAdmin} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} />
      <div className="field full-width"><Field label="Address" value={form.address || ''} onChange={v => updateForm('address', v)} disabled={!isAdmin} /></div>
    </div>
    if (modal === 'Add Customer' || modal === 'Edit Customer') return <div className="form-grid">
      <Field label="Full name" required value={form.full_name || ''} onChange={v => updateForm('full_name', v)} />
      <Field label="Email" type="email" value={form.email || ''} onChange={v => updateForm('email', v)} />
      <Field label="Phone" value={form.phone || ''} onChange={v => updateForm('phone', v)} />
      <SelectField label="Segment" value={form.segment || 'Regular'} onChange={v => updateForm('segment', v)} options={['Regular', 'Silver', 'Gold', 'VIP', 'Business'].map(s => ({ value: s, label: s }))} />
      <div className="field full-width"><Field label="Address" value={form.address || ''} onChange={v => updateForm('address', v)} /></div>
    </div>
    if (modal === 'Stock In' || modal === 'Stock Out' || modal === 'Stock Adjustment') return <div className="form-grid">
      <SelectField label="Product" required value={form.product_id || ''} onChange={v => updateForm('product_id', v)} options={productOptions} />
      {modal === 'Stock Adjustment' && <SelectField label="Adjustment direction" value={form.adjustment_type || 'decrease'} onChange={v => updateForm('adjustment_type', v)} options={[{ value: 'increase', label: 'Increase stock' }, { value: 'decrease', label: 'Decrease stock' }]} />}
      <Field label="Quantity" required type="number" min="1" step="1" value={form.quantity || ''} onChange={v => updateForm('quantity', v)} />
      <Field label="Reason" required value={form.reason || ''} onChange={v => updateForm('reason', v)} placeholder={modal === 'Stock In' ? 'Supplier delivery / opening balance' : modal === 'Stock Out' ? 'Damaged / missing / issue' : 'Physical count correction / damage / found stock'} />
      <Field label="Reference" value={form.reference || ''} onChange={v => updateForm('reference', v)} placeholder="Document or reference number" />
      <div className="field full-width"><Field label="Notes" value={form.notes || ''} onChange={v => updateForm('notes', v)} /></div>
    </div>
    if (modal === 'Create Sale' || modal === 'Create Purchase Order') {
      const purchase = modal === 'Create Purchase Order'
      const subtotal = lineItems.reduce((sum, item) => sum + Number(purchase ? item.unit_cost : item.unit_price) * item.quantity, 0)
      const discount = Number(form.discount || 0)
      return <div className="workflow-form">
        {purchase
          ? <div className="form-grid"><SelectField label="Supplier" required value={form.supplier_id || ''} onChange={v => updateForm('supplier_id', v)} options={[{ value: '', label: 'Select supplier' }, ...supplierOptions]} /><Field label="Expected date" type="date" value={form.expected_date || ''} onChange={v => updateForm('expected_date', v)} /><Field label="Reference number (optional)" value={form.reference_number || ''} onChange={v => updateForm('reference_number', v)} /><Field label="Notes" value={form.notes || ''} onChange={v => updateForm('notes', v)} /></div>
          : <div className="form-grid"><SelectField label="Customer" value={form.customer_id || ''} onChange={v => updateForm('customer_id', v)} options={customerOptions} /><Field label="Discount (₱)" type="number" min="0" step="0.01" value={form.discount || 0} onChange={v => updateForm('discount', v)} /><SelectField label="Payment method" value={form.payment_method || 'Cash'} onChange={v => updateForm('payment_method', v)} options={['Cash', 'Card', 'E-Wallet', 'Bank Transfer'].map(v => ({ value: v, label: v }))} /><SelectField label="Payment status" value={form.payment_status || 'paid'} onChange={v => updateForm('payment_status', v)} options={[{ value: 'paid', label: 'Paid' }, { value: 'pending', label: 'Pending' }]} /><Field label="Reference number (optional)" value={form.reference_number || ''} onChange={v => updateForm('reference_number', v)} /><Field label="Notes" value={form.notes || ''} onChange={v => updateForm('notes', v)} /></div>}
        <div className="line-builder"><h4>Add product line</h4><div className="form-grid">
          <SelectField label="Product" value={lineDraft.productId} onChange={v => {
            const p = productsActive.find(row => row.product_id === v)
            setLineDraft(d => ({ ...d, productId: v, unitCost: p?.cost_price ?? '0' }))
          }} options={productOptions} />
          <Field label="Quantity" type="number" min="1" step="1" value={lineDraft.quantity} onChange={v => setLineDraft(d => ({ ...d, quantity: v }))} />
          {purchase && <Field label="Unit cost (₱)" type="number" min="0" step="0.01" value={lineDraft.unitCost} onChange={v => setLineDraft(d => ({ ...d, unitCost: v }))} />}
          <div className="field field-action"><span>&nbsp;</span><Button kind="outline" onClick={() => addLineItem(purchase ? 'purchase' : 'sale')}>Add line</Button></div>
        </div></div>
        <DataTable headers={['Product', 'Quantity', purchase ? 'Unit cost' : 'Unit price', 'Line total', '']} rows={lineItems.map((item, index) => ({
          key: item.product_id,
          cells: [<b>{item.product_name}</b>, item.quantity, money(purchase ? item.unit_cost : item.unit_price), money(item.quantity * (purchase ? item.unit_cost : item.unit_price)),
            <button className="text-action danger-text" onClick={() => setLineItems(rows => rows.filter((_, i) => i !== index))}>Remove</button>]
        }))} empty="No product lines added yet." />
        <div className="workflow-total"><span>{purchase ? 'Purchase total' : 'Sale subtotal'}</span><b>{money(subtotal)}</b></div>
        {!purchase && <div className="workflow-total"><span>Discount</span><b>−{money(discount)}</b><span>Net total</span><b>{money(Math.max(0, subtotal - discount))}</b></div>}
        {purchase && <p className="muted">Creating a purchase order does not change stock. Stock is added only after you use Receive on the purchase order.</p>}
      </div>
    }
    if (modal === 'Customer History') return <div>
      <div className="detail-grid"><div><small>Customer</small><b>{record?.customer?.full_name || '—'}</b></div><div><small>Segment</small><b>{record?.customer?.segment || 'Regular'}</b></div><div><small>Transactions</small><b>{record?.sales?.length || 0}</b></div><div><small>Total purchases</small><b>{money((record?.sales || []).filter(t => isPaid(t.status)).reduce((sum, t) => sum + Number(t.total_amount || 0), 0))}</b></div></div>
      <DataTable headers={['Date', 'Transaction', 'Subtotal', 'Discount', 'Total', 'Payment', 'Status']} rows={(record?.sales || []).map(t => ({ key: t.transaction_id, cells: [dateTime(t.txn_datetime), String(t.transaction_id).slice(0, 8), money(t.subtotal), money(t.discount), money(t.total_amount), t.payments?.payment_method || '—', <Badge>{t.status}</Badge>] }))} empty="This customer has no sales history yet." />
    </div>
    if (modal === 'Supplier Purchase History') return <div>
      <div className="detail-grid"><div><small>Supplier</small><b>{record?.supplier?.supplier_name || '—'}</b></div><div><small>Purchase orders</small><b>{record?.orders?.length || 0}</b></div><div><small>Received value</small><b>{money((record?.orders || []).filter(po => String(po.status).toLowerCase() === 'received').reduce((sum, po) => sum + Number(po.total_cost || 0), 0))}</b></div><div><small>Open value</small><b>{money((record?.orders || []).filter(po => !['received', 'cancelled'].includes(String(po.status).toLowerCase())).reduce((sum, po) => sum + Number(po.total_cost || 0), 0))}</b></div></div>
      <DataTable headers={['Reference', 'Order date', 'Expected', 'Items', 'Total cost', 'Status']} rows={(record?.orders || []).map(po => ({ key: po.purchase_id, cells: [po.reference_number || String(po.purchase_id).slice(0, 8), shortDate(po.purchase_date), shortDate(po.expected_date), po.purchase_items?.length || 0, money(po.total_cost), <Badge>{po.status}</Badge>] }))} empty="No purchase orders are linked to this supplier." />
    </div>
    if (modal === 'Purchase Details') return <div>
      <div className="detail-grid"><div><small>Purchase order</small><b>{record?.purchase?.reference_number || String(record?.purchase?.purchase_id || '').slice(0, 8)}</b></div><div><small>Supplier</small><b>{record?.purchase?.suppliers?.supplier_name || '—'}</b></div><div><small>Status</small><b><Badge>{record?.purchase?.status}</Badge></b></div><div><small>Total cost</small><b>{money(record?.purchase?.total_cost)}</b></div></div>
      <DataTable headers={['Product', 'SKU', 'Quantity', 'Unit cost', 'Subtotal']} rows={(record?.purchase?.purchase_items || []).map(i => ({ key: i.purchase_item_id, cells: [i.products?.product_name || '—', i.products?.sku || '—', i.quantity, money(i.unit_cost), money(i.subtotal)] }))} empty="No purchase order lines were found." />
      <p className="muted">Inventory changes only when this order is received. Receiving is an all-lines operation and cannot be repeated.</p>
    </div>
    if (modal === 'Transaction Details') return <div>
      <div className="detail-grid"><div><small>Transaction</small><b>{String(record?.sale?.transaction_id || '').slice(0, 8)}</b></div><div><small>Customer</small><b>{record?.sale?.customers?.full_name || 'Walk-in'}</b></div><div><small>Date</small><b>{dateTime(record?.sale?.txn_datetime)}</b></div><div><small>Status</small><Badge>{record?.sale?.status}</Badge></div></div>
      <DataTable headers={['Product', 'SKU', 'Quantity', 'Unit price', 'Subtotal']} rows={(record?.items || []).map(i => ({ key: i.txn_item_id, cells: [i.products?.product_name || '—', i.products?.sku || '—', i.quantity, money(i.unit_price), money(i.subtotal)] }))} empty="No items." />
      <div className="workflow-total"><span>Subtotal</span><b>{money(record?.sale?.subtotal)}</b><span>Discount</span><b>−{money(record?.sale?.discount)}</b><span>Total</span><b>{money(record?.sale?.total_amount)}</b></div>
    </div>
    if (modal === 'Record Payment') return <div className="form-grid">
      <div className="field"><span>Transaction</span><input value={String(record?.transaction_id || '').slice(0, 12)} disabled /></div>
      <div className="field"><span>Amount due</span><input value={money(record?.total_amount)} disabled /></div>
      <SelectField label="Payment method" value={form.payment_method || 'Cash'} onChange={v => updateForm('payment_method', v)} options={['Cash', 'Card', 'E-Wallet', 'Bank Transfer'].map(v => ({ value: v, label: v }))} />
      <Field label="Payment reference" value={form.reference_number || ''} onChange={v => updateForm('reference_number', v)} placeholder="Receipt / terminal reference" />
      <div className="field full-width"><small className="muted">This records payment in the system and completes the transaction. It does not charge a card or initiate an e-wallet transfer.</small></div>
    </div>
    return null
  }

  const submitModal = () => {
    if (modal.includes('Product')) return saveProduct()
    if (modal.includes('Category')) return saveCategory()
    if (modal.includes('Supplier')) return saveSupplier()
    if (modal.includes('Customer')) return saveCustomer()
    if (modal === 'Stock In' || modal === 'Stock Out' || modal === 'Stock Adjustment') return saveStock()
    if (modal === 'Create Sale') return createSale()
    if (modal === 'Create Purchase Order') return createPurchase()
    if (modal === 'Record Payment') return recordPayment()
    return closeModal()
  }

  const title = page === 'Settings' ? 'Company & Store Settings' : page
  const subtitle = {
    Dashboard: 'Live overview based on records in your P Retail Clothing Supabase workspace.',
    Products: 'Manage products, clothing variants, supplier references, and prices.',
    Categories: 'Organize clothing products into reusable catalog categories.',
    Inventory: `${number(totalStock)} units on hand · ${lowProducts.length} low stock · ${outProducts.length} out of stock`,
    Suppliers: 'Maintain supplier contacts and purchasing relationships.',
    Customers: 'Maintain customer records and customer segments.',
    Purchasing: 'Create purchase orders and receive supplier deliveries into inventory.',
    'Sales / Orders': 'Record sales, capture payment status, and track transaction history.',
    'Data Management': 'Review operational datasets and system audit history.',
    Reports: 'Review live sales and inventory performance.',
    Notifications: 'Low-stock alerts and operational events.',
    Settings: 'Maintain organization preferences stored in Supabase.'
  }[page] || ''

  const content = page === 'Dashboard' ? dashboardPage()
    : page === 'Products' ? productsPage()
      : page === 'Categories' ? categoriesPage()
        : page === 'Inventory' ? inventoryPage()
          : page === 'Suppliers' ? suppliersPage()
            : page === 'Customers' ? customersPage()
              : page === 'Purchasing' ? purchasingPage()
                : page === 'Sales / Orders' ? salesPage()
                  : page === 'Reports' ? reportsPage()
                    : page === 'Data Management' ? dataPage()
                      : page === 'Notifications' ? notificationsPage()
                        : settingsPage()

  return <div className={dark ? 'app dark' : 'app'}>
    <aside className={`sidebar ${mobile ? 'show' : ''}`}>
      <div className="brand"><div className="brand-mark">P</div><div><b>P Retail Company</b><small>RETAIL OPERATIONS</small></div><button className="mobile-close" aria-label="Close menu" onClick={() => setMobile(false)}><X size={20} /></button></div>
      <div className="workspace"><small>COMPANY WORKSPACE</small><b>{authProfile?.organizations?.org_name || 'P RETAIL CLOTHING'}</b><span>{roleName} · Signed in</span></div>
      <nav>{visibleNav.map(([group, items]) => <div className="nav-group" key={group}><label>{group}</label>{items.map(([name, Icon]) => <button key={name} className={`nav-item ${page === name ? 'selected' : ''}`} onClick={() => { setTab(sessionStorage.getItem(`pretail:tab:${name}`) || 'All'); setPage(name); setMobile(false); setSearch('') }}><Icon size={18} strokeWidth={1.75} /><span>{name}</span>{name === 'Notifications' && unreadNotifications.length > 0 && <i />}</button>)}</div>)}</nav>
      <div className="profile"><div className="avatar">{(authProfile?.full_name || 'U').split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase()}</div><div><b>{authProfile?.full_name || authProfile?.email || 'User'}</b><small>{roleName}</small></div><button onClick={onSignOut} title="Sign out" aria-label="Sign out"><LogOut size={18} strokeWidth={1.75} /></button></div>
      <div className="sidebar-foot">© 2026 P Retail Company</div>
    </aside>
    <main className="main">
      <header className="topbar"><div className="crumb"><button className="hamb" aria-label="Open menu" onClick={() => setMobile(true)}><Menu size={22} /></button><span>P Retail Clothing</span><span className="crumb-sep">/</span><b>{title}</b></div>
        <div className="top-actions"><span className={`store-status ${loadError ? 'connection-warning' : loading ? 'connection-loading' : ''}`}><i /> {loading ? 'Syncing workspace' : loadError ? 'Data connection issue' : 'Supabase connected'}</span><button className="icon-btn" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} title={dark ? 'Light mode' : 'Dark mode'} onClick={() => chooseDark(!dark)}>{dark ? <Sun size={19} strokeWidth={1.75} /> : <Moon size={19} strokeWidth={1.75} />}</button><button className="icon-btn notification" aria-label="Notifications" onClick={() => setPage('Notifications')}><Bell size={19} strokeWidth={1.75} />{unreadNotifications.length > 0 && <i />}</button><div className="user-chip"><div className="avatar sm">{(authProfile?.full_name || 'U').split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase()}</div><span>{authProfile?.full_name || 'User'}</span></div></div>
      </header>
      <div className="content">
        {content}
        {loading && <div className="inline-info">Loading organization records from Supabase…</div>}
        {loadError && <div className="inline-warning">Data source warning: {loadError}</div>}
      </div>
      <footer>© 2026 P Retail Company · P Retail Clothing <span>Organization-scoped Supabase workspace · {roleName}</span></footer>
    </main>
    {mobile && <div className="scrim" onClick={() => setMobile(false)} />}
    {notice && <div className="toast">{notice}</div>}
    {modal && <Modal title={modal} close={closeModal} wide={modal.startsWith('Create') || ['Transaction Details', 'Customer History', 'Supplier Purchase History', 'Purchase Details'].includes(modal)} footer={<><Button kind="outline" onClick={closeModal} disabled={busy}>Cancel</Button>{!['Transaction Details', 'Customer History', 'Supplier Purchase History', 'Purchase Details'].includes(modal) && <Button onClick={submitModal} disabled={busy || (modal.includes('Product') && !isAdmin) || ((modal.includes('Category') || modal.includes('Supplier')) && !isAdmin)}>{busy ? 'Saving…' : modal.startsWith('Add') ? 'Save' : modal.startsWith('Edit') ? 'Save changes' : modal === 'Create Sale' ? 'Create Sale' : modal === 'Create Purchase Order' ? 'Create Purchase Order' : modal === 'Record Payment' ? 'Record Payment' : 'Save movement'}</Button>}</>}>
      {modalContent()}
    </Modal>}
  </div>
}

export default App
