// supabase-client.js - RP Tulipan Logistic 
// Configuration for Supabase integration

// Insert your Supabase URL and Key here
const SUPABASE_URL = 'https://xtrceqpuwqetzslwxxux.supabase.co';
const SUPABASE_KEY = 'sb_publishable_Wt5TmlxBw3FOtZ_L_oWt0Q_RoMMVuni';

// Initialize the Supabase client
// For browser usage with the CDN, 'supabase' is globally available.
let db;
try {
    if (typeof supabase !== 'undefined') {
        db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
        window.db = db; // Export to window for global access
    } else {
        console.error("Supabase library not loaded. Ensure the CDN script is present.");
    }
} catch (e) {
    console.error("Supabase client failed to initialize:", e);
}

// --- PERMISSION HELPERS ---
function isStudent() {
    return (window.currentUserRole || '').toLowerCase().trim() === 'student';
}

function isAdmin() {
    return (window.currentUserRole || '').toLowerCase().trim() === 'admin';
}
window.isAdmin = isAdmin;

// Employee with full admin actions in Billing and Accounts Receivable,
// except delete. Other modules stay employee.
const BILLING_ACCOUNT_CLERK_EMAILS = ['brenditahdez1208@yahoo.com'];
// Employee who may send invoices from Billing into Accounts Receivable, but not record AR payments.
const BILLING_INVOICE_SENDER_EMAILS = ['rptulipantransport@gmail.com'];

function isStaffEmployeeRole() {
    const role = (window.currentUserRole || '').toLowerCase().trim();
    return role === 'employee' || role === 'staff';
}

function canSendInvoicesToAccount() {
    if (isAdmin()) return true;
    if (!isStaffEmployeeRole()) return false;
    const email = (window.userEmail || '').toLowerCase().trim();
    return BILLING_ACCOUNT_CLERK_EMAILS.includes(email) || BILLING_INVOICE_SENDER_EMAILS.includes(email);
}

function canManageBillingAndReceivables() {
    if (isAdmin()) return true;
    if (!isStaffEmployeeRole()) return false;
    const email = (window.userEmail || '').toLowerCase().trim();
    return BILLING_ACCOUNT_CLERK_EMAILS.includes(email);
}
window.canSendInvoicesToAccount = canSendInvoicesToAccount;
window.canManageBillingAndReceivables = canManageBillingAndReceivables;
window.canCreateInvoicesAndPayments = canSendInvoicesToAccount;

function hideAttendanceAndExpensesModules() {
    if (isAdmin()) return false;
    const email = (window.userEmail || '').toLowerCase().trim();
    return BILLING_ACCOUNT_CLERK_EMAILS.includes(email) || BILLING_INVOICE_SENDER_EMAILS.includes(email);
}
window.hideAttendanceAndExpensesModules = hideAttendanceAndExpensesModules;

function denyNonAdminDelete() {
    if (!isAdmin()) {
        alert("Acceso denegado: Solo los administradores pueden eliminar registros.");
        return true;
    }
    return false;
}
window.denyNonAdminDelete = denyNonAdminDelete;

function checkStudentPermission(moduleName, action = 'modify') {
    if (isStudent()) {
        // Whitelist: Allow creating Tasks and Calls
        if (action === 'create' && (moduleName === 'tasks' || moduleName === 'calls')) {
            return true;
        }
        const msg = `Students cannot ${action} data in ${moduleName}.`;
        console.warn(msg);
        alert(msg);
        return false;
    }
    return true;
}

// --- AUTHENTICATION HELPERS ---
async function signIn(email, password) {
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
}

async function signOut() {
    const { error } = await db.auth.signOut();
    if (error) throw error;
}

async function getSession() {
    const { data: { session }, error } = await db.auth.getSession();
    if (error) throw error;
    return session;
}

async function getProfile(userId) {
    const { data, error } = await db.from('profiles').select('*').eq('id', userId).single();
    if (error) throw error;
    return data;
}

// List queries skip photos/signatures. Open the order (or email/PDF) to load them.
const TRIP_LIST_SELECT = [
    'trip_id','date','size','n_cont','release_no','order_no','city','pickup_address','delivery_place',
    'doors_direction','miles','customer','yard_services','yard_rate','price_per_day','date_out','company',
    'driver','trans_pay','type_payment','sales_price','collect_payment','amount','phone_no','paid_driver',
    'note','service_mode','monthly_rate','start_date_rent','next_due','st_yard','st_rent','st_rate','st_sales',
    'st_amount','pending_balance','email','truck_unit','trailer_unit','final_driver_pay','yard_rate_paid',
    'status','has_trans','has_sales','rel_type','rel_condition','y_cash','r_cash','s_cash','take_tax',
    'tax_percent','hide_amounts','st_tax','qty','invoice_sent','container_source','yard_item_id','created_by',
    'closed_by','move_to_yard','invoice_last_sent','invoice_reminder_count','booking_no','trans_cash_amt',
    'trans_bank_amt','yard_cash_amt','yard_bank_amt','sales_cash_amt','sales_bank_amt','amount_cash_amt',
    'amount_bank_amt','deduct_stock','invoiced_services','cash_collector','driver_cash_held','order_pdf_url',
    'order_pdf_name','trans_extras','trans_extras_rate','st_trans_extra','xe_cash','driver_started_at',
    'driver_started_by','stop_pay_plan','stop_pay_result','stop_pay_result_at','stop_pay_result_by',
    'used_grade','route_stop','needs_delivery_proof','driver_stop_done_at','updated_by','edit_log',
    'receipt_total_only','updated_at','next_day_confirm','next_day_confirm_at',
    'next_day_confirm_sent_at','next_day_confirm_for_date'
].join(',');

async function runTripsListQuery(buildQuery) {
    let { data, error } = await buildQuery(TRIP_LIST_SELECT);
    if (error) {
        console.warn('[Trips] Compact list query failed, loading full rows:', error.message || error);
        const retry = await buildQuery('*');
        data = retry.data;
        error = retry.error;
    }
    if (error) throw error;
    return data || [];
}

function applyDriverTripFilter(query) {
    if (window.currentUserRole === 'driver') {
        const drvRef = (window.currentDriverNameRef || '').toUpperCase().trim();
        const userEmail = (window.userEmail || '').toLowerCase();
        const isRobert = (userEmail === 'cortes410@aol.com' || drvRef === 'ROBERT CORTEZ' || drvRef === 'ROBER CORTES');
        if (!isRobert && drvRef) {
            query = query.ilike('driver', `%${drvRef}%`);
            console.log(`[DRIVER FILTER] Fetching only trips for: ${drvRef}`);
        }
    }
    return query;
}

// Raw "latest 300 trips" request. Throws on error (callers decide what to do).
async function fetchLatestTripsRaw() {
    const data = await runTripsListQuery((cols) => applyDriverTripFilter(
        db.from('trips').select(cols).or('is_deleted.eq.false,is_deleted.is.null').order('date', { ascending: false }).limit(300)
    ));
    console.log("Viajes obtenidos de Supabase:", (data || []).length);
    return data || [];
}

// Several modules ask for the same "latest 300 trips" at startup (Calendar, Docs,
// Driver Settlements). While one request is in flight, everyone shares it instead of
// downloading the same rows again. Nothing is cached after it finishes, so data is
// never older than the request itself.
let _latestTripsInflight = null;

// opts.strict: throw on error instead of returning [] (so callers can show an error
//              instead of an empty table).
// opts.fresh:  never join a request that started earlier (use right after a save).
async function getTrips(opts = {}) {
    const strict = !!(opts && opts.strict);
    const fresh = !!(opts && opts.fresh);
    try {
        let shared = _latestTripsInflight;
        if (!shared || fresh) {
            const own = fetchLatestTripsRaw().finally(() => {
                if (_latestTripsInflight === own) _latestTripsInflight = null;
            });
            _latestTripsInflight = own;
            shared = own;
        }
        const data = await shared;
        // Each caller gets its own array (callers sort/filter in place).
        return data.slice();
    } catch (err) {
        console.error('Error fetching trips:', err);
        if (strict) throw err;
        return [];
    }
}

// Loads ALL trips with ALL fields — for full history browsing
// If dateFrom/dateTo are provided, restricts to that range
// opts.strict: throw on error instead of returning [].
async function getAllTrips(dateFrom = null, dateTo = null, opts = {}) {
    const strict = !!(opts && opts.strict);
    try {
        const data = await runTripsListQuery((cols) => {
            let query = db.from('trips').select(cols).or('is_deleted.eq.false,is_deleted.is.null').order('date', { ascending: false });
            if (dateFrom) query = query.gte('date', dateFrom);
            if (dateTo) query = query.lte('date', dateTo);
            if (opts.signal) query = query.abortSignal(opts.signal);
            return applyDriverTripFilter(query);
        });
        console.log('Historial cargado:', data.length, 'órdenes', dateFrom ? `(${dateFrom} → ${dateTo || 'hoy'})` : '(completo)');
        return data || [];
    } catch (err) {
        const aborted = (opts.signal && opts.signal.aborted) || (err && (err.name === 'AbortError' || /abort/i.test(err.message || '')));
        if (aborted) {
            if (strict) throw err;
            return [];
        }
        console.error('Error fetching all trips:', err);
        if (strict) throw err;
        return [];
    }
}

// Lightweight load — only financial fields for Profit Report
async function getAllTripsForProfit(dateFrom, dateTo) {
    try {
        let query = db
            .from('trips')
            .select('trip_id, order_no, service_mode, monthly_rate, date, status, sales_price, amount, yard_services, yard_rate, price_per_day, date_out, trans_pay, company, has_trans, has_sales, release_no, size, qty, take_tax, tax_percent, container_source, yard_item_id, n_cont, customer, phone_no, trans_extras, trans_extras_rate')
            .or('is_deleted.eq.false,is_deleted.is.null')
            .order('date', { ascending: false });
        if (dateFrom) query = query.gte('date', dateFrom);
        if (dateTo)   query = query.lte('date', dateTo);
        let { data, error } = await query;
        if (error && /trans_extras/i.test(error.message || '')) {
            query = db
                .from('trips')
                .select('trip_id, order_no, service_mode, monthly_rate, date, status, sales_price, amount, yard_services, yard_rate, price_per_day, date_out, trans_pay, company, has_trans, has_sales, release_no, size, qty, take_tax, tax_percent, container_source, yard_item_id, n_cont, customer, phone_no')
                .or('is_deleted.eq.false,is_deleted.is.null')
                .order('date', { ascending: false });
            if (dateFrom) query = query.gte('date', dateFrom);
            if (dateTo)   query = query.lte('date', dateTo);
            const retry = await query;
            data = retry.data;
            error = retry.error;
        }
        if (error) throw error;
        console.log("Datos financieros cargados para Profit Report:", data.length);
        return data || [];
    } catch (err) {
        console.error('Error fetching profit data:', err);
        return [];
    }
}

async function getPendingBillingTrips() {
    try {
        const data = await runTripsListQuery((cols) =>
            db.from('trips').select(cols).or('is_deleted.eq.false,is_deleted.is.null').order('date', { ascending: false }).limit(2000)
        );
        console.log('[BILLING] Consultando datos de cobro independientes:', data.length);
        return data || [];
    } catch (err) {
        console.error('Error fetching billing trips:', err);
        return [];
    }
}

// Dedicated function for Activity Logs to be used only when needed
async function getActivityLogs(limit = 100) {
    try {
        const { data, error } = await db
            .from('activity_logs')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(limit);
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.error('Error fetching activity logs:', err);
        return [];
    }
}



function isMissingReceiptTotalOnlyColumn(error) {
    const msg = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
    const code = (error?.code || '').toString();
    return code === 'PGRST204' || (msg.includes('receipt_total_only') && (msg.includes('column') || msg.includes('schema') || msg.includes('could not find')));
}

async function addTrip(tripData) {
    if (!checkStudentPermission('calendar', 'create')) return null;
    let { data, error } = await db.from('trips').insert([tripData]);
    if (error && tripData && tripData.receipt_total_only !== undefined && isMissingReceiptTotalOnlyColumn(error)) {
        const fallback = { ...tripData };
        delete fallback.receipt_total_only;
        const retry = await db.from('trips').insert([fallback]);
        data = retry.data;
        error = retry.error;
    }
    if (error) { console.error('Error adding trip:', error); throw error; }
    return data;
}

async function updateTrip(tripId, updateData) {
    if (!checkStudentPermission('calendar', 'update')) return null;
    let { data, error } = await db.from('trips').update(updateData).eq('trip_id', tripId);
    if (error && updateData && updateData.receipt_total_only !== undefined && isMissingReceiptTotalOnlyColumn(error)) {
        const fallback = { ...updateData };
        delete fallback.receipt_total_only;
        const retry = await db.from('trips').update(fallback).eq('trip_id', tripId);
        data = retry.data;
        error = retry.error;
        console.warn('[Trips] receipt_total_only column missing — run supabase-receipt-total-only.sql');
    }
    if (error) { console.error('Error updating trip:', error); throw error; }
    if (window.logActivity) window.logActivity("UPDATED_RECORD", `[${new Date().toLocaleString()}] Modificó Viaje ID: ${tripId}`);
    return data;
}

async function deleteTrip(tripId) {
    if (!isAdmin()) { alert("Acceso denegado: Solo los administradores pueden eliminar registros."); return; }
    const { error } = await db.from('trips').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('trip_id', tripId);
    if (error) { console.error('Error deleting trip:', error); throw error; }
    if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Viaje ID: ${tripId}`);
}

// Helper for Releases
async function getReleases() {
    try {
        const { data, error } = await db.from('releases')
            .select('id, release_no, date, type, condition, depot, depot_address, city, qty_20, price_20, qty_40, price_40, qty_45, price_45, seller, total_stock, container_size, paid, is_cash, created_by, note')
            .or('is_deleted.eq.false,is_deleted.is.null')
            .order('created_at', { ascending: false })
            .limit(250); // Reduced limit for faster IO performance
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.error('Error fetching releases:', err);
        return [];
    }
}

function isMissingUsedGradeColumn(error) {
    const msg = `${error?.message || ''} ${error?.details || ''} ${error?.hint || ''}`.toLowerCase();
    const code = (error?.code || '').toString();
    return code === 'PGRST204' || (msg.includes('used_grade') && (msg.includes('column') || msg.includes('schema') || msg.includes('could not find')));
}

async function addRelease(releaseData) {
    if (!checkStudentPermission('releases', 'create')) return null;
    let { data, error } = await db.from('releases').insert([releaseData]).select();
    if (error && releaseData && releaseData.used_grade !== undefined && isMissingUsedGradeColumn(error)) {
        const fallback = { ...releaseData };
        delete fallback.used_grade;
        const retry = await db.from('releases').insert([fallback]).select();
        data = retry.data;
        error = retry.error;
        if (!error) console.warn('[Releases] used_grade column missing — run: ALTER TABLE releases ADD COLUMN used_grade text;');
    }
    if (error) { console.error('Error adding release:', error); throw error; }
    return data;
}

async function updateRelease(id, updateData) {
    if (!checkStudentPermission('releases', 'update')) return null;
    if (!isAdmin()) {
        alert('Only an administrator can modify an existing release.');
        return null;
    }
    let { data, error } = await db.from('releases').update(updateData).eq('id', id).select();
    if (error && updateData && updateData.used_grade !== undefined && isMissingUsedGradeColumn(error)) {
        const fallback = { ...updateData };
        delete fallback.used_grade;
        const retry = await db.from('releases').update(fallback).eq('id', id).select();
        data = retry.data;
        error = retry.error;
        if (!error) console.warn('[Releases] used_grade column missing — run: ALTER TABLE releases ADD COLUMN used_grade text;');
    }
    if (error) { console.error('Error updating release:', error); throw error; }
    if (window.logActivity) window.logActivity("UPDATED_RECORD", `[${new Date().toLocaleString()}] Modificó Release ID: ${id}`);
    return data;
}

// Helper for Expenses
async function getExpenses() {
    try {
        const pageSize = 1000;
        const selectWithLine = 'id, date, category, description, amount, note, payment_method, profit_line';
        const selectFallback = 'id, date, category, description, amount, note, payment_method';
        let useFallback = false;
        const all = [];

        for (let from = 0; ; from += pageSize) {
            const to = from + pageSize - 1;
            const cols = useFallback ? selectFallback : selectWithLine;
            let { data, error } = await db.from('expenses')
                .select(cols)
                .or('is_deleted.eq.false,is_deleted.is.null')
                .order('date', { ascending: false })
                .order('id', { ascending: false })
                .range(from, to);

            if (error && !useFallback && String(error.message || '').toLowerCase().includes('profit_line')) {
                console.warn('profit_line column missing — run supabase-add-expense-profit-line.sql. Falling back.');
                useFallback = true;
                from -= pageSize;
                continue;
            }
            if (error) throw error;

            const rows = data || [];
            if (useFallback) {
                all.push(...rows.map(e => ({ ...e, profit_line: null })));
            } else {
                all.push(...rows);
            }

            if (rows.length < pageSize) break;
        }

        console.log('[EXPENSES] Loaded full history:', all.length);
        return all;
    } catch (err) {
        console.error('Error fetching expenses:', err);
        return [];
    }
}

async function addExpense(expenseData) {
    if (!checkStudentPermission('expenses', 'create')) return null;
    const { data, error } = await db.from('expenses').insert([expenseData]).select();
    if (error) { console.error('Error adding expense:', error); throw error; }
    return data;
}

async function updateExpenseProfitLines(ids, profitLine) {
    if (!checkStudentPermission('expenses', 'create')) return null;
    if (!ids || ids.length === 0) return [];
    const line = (profitLine && String(profitLine).trim()) ? String(profitLine).trim() : null;
    const all = [];
    const chunkSize = 80;
    for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const { data, error } = await db.from('expenses')
            .update({ profit_line: line })
            .in('id', chunk)
            .select('id, date, category, description, amount, note, payment_method, profit_line');
        if (error) { console.error('Error updating expense profit lines:', error); throw error; }
        if (data) all.push(...data);
    }
    if (window.logActivity) {
        window.logActivity("UPDATED_RECORD", `[${new Date().toLocaleString()}] Assigned profit_line=${line || 'null'} to ${ids.length} expense(s)`);
    }
    return all;
}

async function deleteExpense(expenseId) {
    if (!isAdmin()) { alert("Acceso denegado: Solo los administradores pueden eliminar registros."); return; }
    const { error } = await db.from('expenses').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('id', expenseId);
    if (error) { console.error('Error deleting expense:', error); throw error; }
    if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Gasto ID: ${expenseId}`);
}

async function deleteExpenses(expenseIds) {
    if (!isAdmin()) { alert("Acceso denegado: Solo los administradores pueden eliminar registros."); return; }
    const ids = [...new Set((expenseIds || []).filter(Boolean).map(id => String(id)))];
    if (!ids.length) return;
    const stamp = new Date().toISOString();
    const by = window.userEmail;
    for (let i = 0; i < ids.length; i += 100) {
        const chunk = ids.slice(i, i + 100);
        const { error } = await db.from('expenses').update({ is_deleted: true, deleted_at: stamp, deleted_by: by }).in('id', chunk);
        if (error) { console.error('Error deleting expenses:', error); throw error; }
    }
    if (window.logActivity) {
        window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó ${ids.length} gasto(s)`);
    }
}

// Helper for Fleet
async function getFleet() {
    const { data, error } = await db.from('fleet').select('*').or('is_deleted.eq.false,is_deleted.is.null');
    if (error) { console.error('Error fetching fleet:', error); return []; }
    return data;
}

async function saveFleet(fleetData) {
    if (!checkStudentPermission('fleet', 'save')) return null;
    const { data, error } = await db.from('fleet').upsert([fleetData], { onConflict: 'unit_id' });
    if (error) { console.error('Error saving fleet:', error); throw error; }
    return data;
}

async function supabaseDeleteFleetUnit(unitId) {
    if (denyNonAdminDelete()) return;
    const { error } = await db.from('fleet').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('unit_id', unitId);
    if (error) { console.error('Error deleting unit:', error); throw error; }
    if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Equipo Flota ID: ${unitId}`);
}
window.supabaseDeleteFleetUnit = supabaseDeleteFleetUnit;

// Helper for Rentals
async function getRentals() {
    try {
        const threeMonthsAgo = new Date();
        threeMonthsAgo.setDate(threeMonthsAgo.getDate() - 90);
        const dateStr = threeMonthsAgo.toISOString().split('T')[0];

        const { data, error } = await db.from('rentals')
            .select('*')
            .or('is_deleted.eq.false,is_deleted.is.null')
            .or(`status.eq.ACTIVE,start_date.gte.${dateStr}`)
            .order('start_date', { ascending: false });
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.error('Error fetching rentals:', err);
        return [];
    }
}

async function addRental(rentalData) {
    if (!checkStudentPermission('rentals', 'create')) return null;
    const { data, error } = await db.from('rentals').insert([rentalData]);
    if (error) { console.error('Error adding rental:', error); throw error; }
    return data;
}

async function updateRental(id, updateData) {
    if (!checkStudentPermission('rentals', 'update')) return null;
    const { data, error } = await db.from('rentals').update(updateData).eq('id', id).select();
    if (error) { console.error('Error updating rental:', error); throw error; }
    if (window.logActivity) window.logActivity("UPDATED_RECORD", `[${new Date().toLocaleString()}] Modificó Rental ID: ${id}`);
    return data;
}

async function updateRentalsBatch(ids, updateData) {
    if (!checkStudentPermission('rentals', 'update-batch')) return;
    if (!ids || ids.length === 0) return;
    const { data, error } = await db.from('rentals').update(updateData).in('id', ids).select();
    if (error) { console.error('Error updating rentals batch:', error); throw error; }
    if (window.logActivity) window.logActivity("UPDATED_RECORD", `[${new Date().toLocaleString()}] Modificó Rentals Batch IDs: ${ids.join(',')}`);
    return data;
}

async function deleteRental(id) {
    if (!isAdmin()) { alert("Acceso denegado: Solo los administradores pueden eliminar registros."); return; }
    const { error, data } = await db.from('rentals').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('id', id).select();
    if (error) { console.error('Error deleting rental:', error); throw error; }
    if (!data || data.length === 0) {
        throw new Error("El registro no se pudo eliminar en la base de datos (0 filas afectadas). Esto puede deberse a un problema de permisos en Supabase o a que el registro ya no existe.");
    }
    if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Rental ID: ${id}`);
}

// MIGRATION TOOL: Help move data from LocalStorage to Supabase
async function migrateDataToSupabase() {
    console.log("Starting migration...");

    // 1. Migrate Expenses
    const localExpenses = JSON.parse(localStorage.getItem('expensesTableData') || '[]');
    if (localExpenses.length > 0) {
        const formattedExpenses = localExpenses.map(row => ({
            date: row[0] === '---' ? null : row[0],
            category: row[1],
            description: row[2],
            amount: parseFloat(row[3].replace('$', '').replace(/,/g, '')) || 0,
            note: row[4]
        }));
        const { error } = await db.from('expenses').insert(formattedExpenses);
        if (error) console.error("Error migrating expenses:", error);
        else console.log("Expenses migrated successfully!");
    }

    // 2. Migrate Fleet
    const localFleet = JSON.parse(localStorage.getItem('fleetData') || '[]');
    if (localFleet.length > 0) {
        const formattedFleet = localFleet.map(u => ({
            unit_id: u.id,
            type: u.type,
            unit_number: u.num,
            vin: u.vin,
            plate: u.plate,
            year: parseInt(u.year) || null,
            miles: parseInt(u.miles) || 0,
            last_service_date: u.lastDate === '' ? null : u.lastDate,
            last_service_miles: parseInt(u.lastMiles) || 0,
            next_service_due_date: u.dueDate === '' ? null : u.dueDate,
            next_service_due_miles: parseInt(u.dueMiles) || 0,
            status: u.status
        }));
        const { error } = await db.from('fleet').upsert(formattedFleet, { onConflict: 'unit_id' });
        if (error) console.error("Error migrating fleet:", error);
        else console.log("Fleet migrated successfully!");
    }

    // 3. Migrate Releases
    const localReleases = JSON.parse(localStorage.getItem('releasesTableData') || '[]');
    if (localReleases.length > 0) {
        const formattedReleases = localReleases.map(row => ({
            release_no: row[0],
            date: row[1] === '---' ? null : row[1],
            type: row[2],
            depot: row[3],
            city: row[4],
            qty_20: parseInt(row[5]) || 0,
            price_20: parseFloat(row[6]) || 0,
            qty_40: parseInt(row[7]) || 0,
            price_40: parseFloat(row[8]) || 0,
            qty_45: parseInt(row[9]) || 0,
            price_45: parseFloat(row[10]) || 0,
            seller: row[11],
            total_stock: parseInt(row[12]) || 0
        }));
        const { error } = await db.from('releases').insert(formattedReleases);
        if (error) console.error("Error migrating releases:", error);
        else console.log("Releases migrated successfully!");
    }

    // 4. Migrate Trips
    const localTrips = JSON.parse(localStorage.getItem('logisticsTableData') || '[]');
    if (localTrips.length > 0) {
        const formattedTrips = localTrips.map(row => ({
            trip_id: row[0],
            date: row[1] === '---' ? null : row[1],
            size: row[2],
            n_cont: row[3],
            release_no: row[4],
            order_no: row[5],
            city: row[6],
            pickup_address: row[7],
            delivery_place: row[8],
            doors_direction: row[9],
            miles: parseFloat(row[10]) || 0,
            customer: row[11],
            yard_services: row[13],
            yard_rate: parseFloat(row[14]) || 0,
            date_out: row[15] === '---' ? null : row[15],
            day_rate: parseFloat(row[16]) || 0,
            company: row[17],
            driver: row[18],
            trans_pay: parseFloat(row[19]) || 0,
            type_payment: row[20],
            sales_price: parseFloat(row[21]) || 0,
            collect_payment: row[22],
            amount: parseFloat(row[23]) || 0,
            phone_no: row[24],
            paid_driver: parseFloat(row[25]) || 0,
            status: row[26],
            commission_percent: row[27],
            commission_driver: parseFloat(row[28]) || 0,
            income_dis_fee: parseFloat(row[29]) || 0,
            invoice: row[30],
            note: row[31],
            service_mode: row[32],
            monthly_rate: parseFloat(row[33]) || 0,
            start_date_rent: row[34] === '---' ? null : row[34],
            next_due: row[35] === '---' ? null : row[35],
            st_yard: row[36],
            st_rent: row[37],
            st_rate: row[38],
            st_sales: row[39],
            st_amount: row[40],
            pending_balance: parseFloat(row[41].replace('$', '').replace(/,/g, '')) || 0,
            payout_status: row[42],
            email: row[43]
        }));
        const { error } = await db.from('trips').insert(formattedTrips);
        if (error) console.error("Error migrating trips:", error);
        else console.log("Trips migrated successfully!");
    }
}

// --- STORAGE HELPERS ---
async function uploadReceipt(blob, filename) {
    const filePath = `${filename}`;
    const { data, error } = await db.storage
        .from('receipts')
        .upload(filePath, blob, {
            cacheControl: '3600',
            upsert: true
        });

    if (error) {
        console.error('Error uploading to Supabase Storage:', error);
        throw error;
    }

    // Get Public URL
    const { data: { publicUrl } } = db.storage
        .from('receipts')
        .getPublicUrl(filePath);

    return publicUrl;
}

async function getTripDetails(tripId) {
    try {
        const { data, error } = await db
            .from('trips')
            .select('*')
            .eq('trip_id', tripId)
            .or('is_deleted.eq.false,is_deleted.is.null')
            .maybeSingle();
        if (error) throw error;
        return data;
    } catch (err) {
        console.error('Error fetching trip details:', err);
        return null;
    }
}

function applyProofFieldsToRow(row, details) {
    if (!row || !details) return row;
    row[54] = details.signature || '';
    row[55] = Array.isArray(details.photos) ? details.photos : (typeof details.photos === 'string' ? (() => { try { return JSON.parse(details.photos); } catch (e) { return []; } })() : []);
    row[56] = details.signature_driver || '';
    if (details.order_pdf_url !== undefined) row[78] = details.order_pdf_url || '';
    if (details.order_pdf_name !== undefined) row[79] = details.order_pdf_name || '';
    if (Array.isArray(details.order_pdf_signatures)) row[80] = details.order_pdf_signatures;
    else if (typeof details.order_pdf_signatures === 'string') {
        try { row[80] = JSON.parse(details.order_pdf_signatures || '[]') || []; }
        catch (e) { row[80] = []; }
    }
    return row;
}

window.ensureTripProofLoaded = async function (row) {
    if (!row || !row[0]) return row;
    if (row[55] !== undefined) return row;
    const details = await getTripDetails(row[0]);
    if (!details) return row;
    applyProofFieldsToRow(row, details);
    return row;
};

window.withRefreshButton = async function (btnOrId, workFn, errorLabel) {
    const btn = typeof btnOrId === 'string' ? document.getElementById(btnOrId) : (btnOrId || null);
    const icon = btn ? btn.querySelector('i') : null;
    if (btn) btn.disabled = true;
    if (icon) icon.classList.add('fa-spin');
    try {
        await workFn();
    } catch (err) {
        const label = errorLabel || 'module';
        console.error('Error refreshing ' + label + ':', err);
        alert('Error refreshing ' + label + ': ' + (err.message || err));
    } finally {
        if (btn) btn.disabled = false;
        if (icon) icon.classList.remove('fa-spin');
    }
};

// Global Exports
window.getTripDetails = getTripDetails;
window.getTrips = getTrips;
window.getPendingBillingTrips = getPendingBillingTrips;
window.getActivityLogs = getActivityLogs;
window.addTrip = addTrip;
window.updateTrip = updateTrip;
window.deleteTrip = deleteTrip;
window.getRentals = getRentals;
window.addRental = addRental;
window.updateRental = updateRental;
window.updateRentalsBatch = updateRentalsBatch;
window.deleteRental = deleteRental;
window.getReleases = getReleases;

async function getReleaseHoldTrips() {
    try {
        const { data, error } = await db.from('trips')
            .select('trip_id, release_no, qty, n_cont, status, container_source, has_sales, move_to_yard, service_mode, note, order_no, date')
            .or('is_deleted.eq.false,is_deleted.is.null')
            .not('release_no', 'is', null)
            .neq('release_no', '')
            .neq('release_no', '---')
            .order('date', { ascending: false })
            .limit(3000);
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.error('Error fetching release holds:', err);
        return [];
    }
}
window.getReleaseHoldTrips = getReleaseHoldTrips;
window.addRelease = addRelease;
window.updateRelease = updateRelease;
window.getExpenses = getExpenses;
window.addExpense = addExpense;
window.updateExpenseProfitLines = updateExpenseProfitLines;
window.deleteExpense = deleteExpense;
window.deleteExpenses = deleteExpenses;
window.getFleet = getFleet;
window.saveFleet = saveFleet;
window.migrateDataToSupabase = migrateDataToSupabase;
window.uploadReceipt = uploadReceipt;
window.getAllTripsForProfit = getAllTripsForProfit;
window.getAllTrips = getAllTrips;
