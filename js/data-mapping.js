        window.normalizeUsedGrade = function (cond, grade) {
            const g = String(grade || '').trim().toUpperCase();
            return (g === 'WWT' || g === 'CW') ? g : '';
        };

        window.syncUsedGradeUi = function () {};

        window.getCollectAtStop = function (row) {
            const amount = parseFloat(row && row[22]) || 0;
            if (amount < 0.01) return null;
            return { amount };
        };

        window.getCalendarFormOrderTotal = function () {
            const n = (id) => parseFloat(String(document.getElementById(id)?.value || '0').replace(/[$,]/g, '')) || 0;
            const qty = Math.max(1, parseInt(document.getElementById('in-qty')?.value, 10) || 1);
            if (typeof window.calculateTransExtrasTotal === 'function') window.calculateTransExtrasTotal();
            const subtotal = ((n('in-rate') + n('in-trans-extras-rate') + n('in-sales') + n('in-yardrate')) * qty) + n('in-rent-price');
            const showTax = !!document.getElementById('in-showtax')?.checked;
            const pct = n('in-taxpercent') || 7;
            const total = showTax ? subtotal + (subtotal * pct / 100) : subtotal;
            return Math.round(total * 100) / 100;
        };

        window.fillCollectAtStopFromOrderTotal = function () {
            const el = document.getElementById('in-amount');
            if (!el) return;
            const total = window.getCalendarFormOrderTotal();
            el.value = total > 0 ? total.toFixed(2) : '';
            el.dispatchEvent(new Event('input', { bubbles: true }));
        };

        window.parseTransExtras = function (raw) {
            if (!raw || raw === '---' || raw === 'NO' || raw === 'YES') return [];
            if (Array.isArray(raw)) {
                return raw.map((s) => ({
                    desc: (s && s.desc) ? String(s.desc).trim() : 'Extra service',
                    price: parseFloat(s && s.price) || 0
                })).filter((s) => s.desc || s.price > 0);
            }
            if (typeof raw === 'string' && raw.trim().startsWith('[')) {
                try {
                    return window.parseTransExtras(JSON.parse(raw));
                } catch (e) {
                    return [];
                }
            }
            return [];
        };

        window.transExtrasTotal = function (rowOrRaw) {
            if (rowOrRaw && typeof rowOrRaw === 'object' && !Array.isArray(rowOrRaw) && rowOrRaw.trans_extras_rate != null) {
                const direct = parseFloat(rowOrRaw.trans_extras_rate) || 0;
                if (direct > 0) return direct;
                return window.parseTransExtras(rowOrRaw.trans_extras).reduce((s, it) => s + (parseFloat(it.price) || 0), 0);
            }
            if (Array.isArray(rowOrRaw) || rowOrRaw == null || typeof rowOrRaw === 'string') {
                const row = Array.isArray(rowOrRaw) ? rowOrRaw : null;
                if (row) {
                    const direct = parseFloat(row[82]) || 0;
                    if (direct > 0) return direct;
                    return window.parseTransExtras(row[81]).reduce((s, it) => s + (parseFloat(it.price) || 0), 0);
                }
                return window.parseTransExtras(rowOrRaw).reduce((s, it) => s + (parseFloat(it.price) || 0), 0);
            }
            return 0;
        };

        window.getServiceSplitProgress = function (opts) {
            const total = parseFloat(opts && opts.total) || 0;
            const cash = parseFloat(opts && opts.cash) || 0;
            const bank = parseFloat(opts && opts.bank) || 0;
            const paidRaw = opts && opts.paid;
            const stPaid = paidRaw === true || paidRaw === 'PAID' || paidRaw === 'true' || paidRaw === 'YES';
            const isSplit = cash > 0.009 && bank > 0.009;
            const cashPaid = !!(opts && opts.cashPaid) || stPaid;
            const bankPaid = !!(opts && opts.bankPaid) || stPaid;
            if (stPaid && !isSplit) {
                return { total, received: total, due: 0, cash, bank, cashPaid, bankPaid, isSplit, fullyPaid: true };
            }
            if (isSplit) {
                const received = (bankPaid ? bank : 0) + (cashPaid ? cash : 0);
                const due = Math.max(0, total - received);
                return { total, received, due, cash, bank, cashPaid, bankPaid, isSplit: true, fullyPaid: due < 0.01 };
            }
            return { total, received: stPaid ? total : 0, due: stPaid ? 0 : total, cash, bank, cashPaid, bankPaid, isSplit: false, fullyPaid: stPaid };
        };

        window.getTransportSplitProgress = function (row) {
            if (!row) return window.getServiceSplitProgress({});
            const qty = parseInt(row[53]) || 1;
            const pay = window.parsePayMeta ? window.parsePayMeta(row[25]) : {};
            return window.getServiceSplitProgress({
                total: (parseFloat(String(row[18] || '0').replace(/[$,]/g, '')) || 0) * qty,
                cash: parseFloat(row[66]) || 0,
                bank: parseFloat(row[67]) || 0,
                paid: row[32],
                cashPaid: !!pay.tc,
                bankPaid: !!pay.tb
            });
        };

        // Global Utility for Date Formatting (MM/DD/YYYY)
        window.formatDateMMDDYYYY = (ds) => {
            if (!ds || ds === '---') return '---';
            // Handle ISO/YYYY-MM-DD strings
            if (typeof ds === 'string' && ds.includes('-')) {
                const parts = ds.split('T')[0].split('-');
                if (parts.length === 3) {
                    const [y, m, d] = parts;
                    return `${m}/${d}/${y}`;
                }
            }
            // Fallback for Date Objects or other strings
            try {
                const dObj = new Date(ds);
                if (!isNaN(dObj.getTime())) {
                    const m = String(dObj.getUTCMonth() + 1).padStart(2, '0');
                    const d = String(dObj.getUTCDate()).padStart(2, '0');
                    const y = dObj.getUTCFullYear();
                    return `${m}/${d}/${y}`;
                }
            } catch (e) {}
            return ds;
        };

        /** Global Utility to format phone number to US standard */
        window.formatUSPhone = (val) => {
            if (!val) return "";
            const isPlusOne = val.startsWith('+1') || val === '+';
            if (val === '+') return '+';
            const digits = val.replace(/\D/g, '');
            if (isPlusOne) {
                let d = digits;
                if (d.startsWith('1')) d = d.substring(1);
                let res = '+1';
                if (d.length > 0) res += '(' + d.substring(0, 3);
                if (d.length > 3) res += ')-' + d.substring(3, 6);
                if (d.length > 6) res += '-' + d.substring(6, 10);
                return res;
            } else {
                let d = digits;
                let res = '';
                if (d.length > 0) res += d.substring(0, 3);
                if (d.length > 3) res += '-' + d.substring(3, 6);
                if (d.length > 6) res += '-' + d.substring(6, 10);
                return res;
            }
        };
        window.parseNeedsDeliveryProof = function (raw, fallback) {
            if (raw === false || raw === 'false' || raw === 0 || raw === '0') return false;
            if (raw === true || raw === 'true' || raw === 1 || raw === '1') return true;
            return fallback !== false;
        };

        window.mapTripToArray = mapTripToArray;
        function mapTripToArray(t) {
            const normPaid = (val) => (val === true || val === 1 || val === 'PAID' || val === 'true') ? 'PAID' : 'PEND';

            const safeParse = (val, fallback) => {
                if (!val) return fallback;
                if (typeof val === 'object') return val;
                try {
                    return JSON.parse(val);
                } catch (e) {
                    return fallback;
                }
            };

            return [
                t.trip_id || '',           // 0
                t.date || '---',           // 1
                t.size || '---',           // 2
                t.n_cont || '---',         // 3
                t.release_no || '---',      // 4
                t.order_no || '---',       // 5
                t.city || '---',           // 6
                t.pickup_address || '---',  // 7
                t.delivery_place || '---',  // 8
                t.doors_direction || '---', // 9
                t.miles || 0,              // 10
                t.customer || '---',       // 11
                t.yard_services || '---',  // 12 (in-yard)
                t.yard_rate || 0,          // 13 (in-yardrate)
                t.price_per_day || 0,      // 14 (in-priceperday)
                t.date_out || '---',       // 15 (in-dateout)
                t.company || '---',        // 16 (in-company)
                t.driver || '---',         // 17 (in-driver)
                t.trans_pay || 0,          // 18 (in-rate)
                t.type_payment || '---',   // 19 (in-paytype)
                t.sales_price || 0,        // 20 (in-sales)
                t.collect_payment || '---', // 21 (in-collect)
                t.amount || 0,             // 22 (in-amount)
                t.phone_no || '---',       // 23 (in-phone)
                t.paid_driver || 0,         // 24 (in-paiddriver)
                t.note || '---',           // 25 (in-note)
                t.service_mode || 'SALE',  // 26 (in-mode)
                t.monthly_rate || 0,       // 27 (in-mrate)
                t.start_date_rent || '---', // 28 (in-sdaterent)
                t.next_due || '---',       // 29 (in-nextdue)
                normPaid(t.st_yard),       // 30
                normPaid(t.st_rent),       // 31
                normPaid(t.st_rate || t.trans_pay_paid),  // 32
                normPaid(t.st_sales || t.sales_price_paid),// 33
                normPaid(t.st_amount || t.amount_paid || t.paid), // 34
                `$${(t.pending_balance || 0).toFixed(2)}`,       // 35
                t.email || '---',          // 36
                t.truck_unit || '---',      // 37
                t.trailer_unit || '---',    // 38
                t.final_driver_pay || 0,    // 39
                t.yard_rate_paid || false,  // 40
                t.status || 'PENDING_PAYMENT', // 41
                (t.has_trans === 'YES' || t.has_trans === true) ? 'YES' : 'NO', // 42
                (t.has_sales === 'YES' || t.has_sales === true) ? 'YES' : 'NO', // 43
                t.rel_type || '---',        // 44
                t.rel_condition || '---',   // 45
                t.y_cash || false,          // 46
                t.r_cash || false,          // 47
                t.s_cash || false,          // 48
                t.take_tax || false,        // 49 (Persisted per order)
                t.tax_percent || 0,         // 50 (Persisted per order)
                t.hide_amounts || false,    // 51 show prices & totals on receipt
                t.st_tax || 'PEND',          // 52
                t.qty || 1,                  // 53
                Object.prototype.hasOwnProperty.call(t, 'signature') ? (t.signature || '') : undefined, // 54
                Object.prototype.hasOwnProperty.call(t, 'photos') ? safeParse(t.photos, []) : undefined, // 55
                Object.prototype.hasOwnProperty.call(t, 'signature_driver') ? (t.signature_driver || '') : undefined, // 56
                t.invoice_sent || 'NO',       // 57
                t.container_source || 'RELEASE', // 58
                t.yard_item_id || '',          // 59
                t.created_by || '---',         // 60
                t.closed_by || '---',          // 61
                t.move_to_yard || false,       // 62
                t.invoice_last_sent || null,    // 63  NEW — ISO date string of last invoice send
                t.invoice_reminder_count || 0,  // 64  NEW — total sends/reminders counter
                t.booking_no || '---',          // 65  NEW — Booking Number
                t.trans_cash_amt || 0,          // 66  NEW — Split amount cash for transport
                t.trans_bank_amt || 0,          // 67  NEW — Split amount bank for transport
                t.yard_cash_amt || 0,           // 68  NEW — Split amount cash for yard
                t.yard_bank_amt || 0,           // 69  NEW — Split amount bank for yard
                t.sales_cash_amt || 0,          // 70  NEW — Split amount cash for sales
                t.sales_bank_amt || 0,          // 71  NEW — Split amount bank for sales
                t.amount_cash_amt || 0,         // 72  NEW — Split amount cash for amount
                t.amount_bank_amt || 0,         // 73  NEW — Split amount bank for amount
                t.deduct_stock !== null && t.deduct_stock !== undefined ? t.deduct_stock : null, // 74 — Informational: this order takes containers out of its Release (set on save; stock itself is counted by container number, see release-stock.js)
                t.invoiced_services || null,    // 75 — Invoiced Services
                t.cash_collector || '',         // 76 — office | driver
                parseFloat(t.driver_cash_held) || 0, // 77 — open cash still with driver
                t.order_pdf_url || '',          // 78 — attached order PDF url
                t.order_pdf_name || '',         // 79 — original PDF file name
                Object.prototype.hasOwnProperty.call(t, 'order_pdf_signatures') ? safeParse(t.order_pdf_signatures, []) : undefined, // 80
                t.trans_extras || '[]',         // 81 — extra transport services JSON
                parseFloat(t.trans_extras_rate) || 0, // 82
                normPaid(t.st_trans_extra),     // 83
                t.xe_cash || false,             // 84
                t.driver_started_at || '',      // 85 — driver started this trip
                t.driver_started_by || '',      // 86
                t.stop_pay_plan || '',          // 87 — CASH | ZELLE | BILL_LATER
                t.stop_pay_result || '',        // 88 — WAITING | PAID_CASH | PAID_ZELLE
                t.stop_pay_result_at || '',     // 89
                t.stop_pay_result_by || '',     // 90
                window.normalizeUsedGrade(t.rel_condition, t.used_grade), // 91
                (function () {
                    const n = parseInt(t.route_stop, 10);
                    return (n >= 1 && n <= 99) ? n : '';
                }()),                   // 92 — driver day stop 1, 2, 3
                window.parseNeedsDeliveryProof(t.needs_delivery_proof, true), // 93
                t.driver_stop_done_at || '', // 94
                t.updated_by || '',          // 95
                (typeof t.edit_log === 'string' ? t.edit_log : JSON.stringify(t.edit_log || [])), // 96
                t.receipt_total_only === true || t.receipt_total_only === 'true', // 97 receipt: total only, no line items
                t.next_day_confirm || '',        // 98 sent | yes | no
                t.next_day_confirm_at || ''      // 99 when customer tapped YES/NO
            ];
        }


        // Maps sidebar save rowData (no trip UUID in row — checkboxes inserted before last field)
        function mapArrayToTrip(row) {
            const obj = {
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
                yard_services: row[12],
                yard_rate: parseFloat(row[13]) || 0,
                price_per_day: parseFloat(row[14]) || 0,
                date_out: row[15] === '---' ? null : row[15],
                company: row[16],
                driver: row[17],
                trans_pay: parseFloat(row[18]) || 0,
                type_payment: row[19],
                sales_price: parseFloat(row[20]) || 0,
                collect_payment: row[21],
                amount: parseFloat(row[22]) || 0,
                phone_no: row[23],
                paid_driver: parseFloat(row[24]) || 0,
                note: row[25],
                service_mode: row[26] || 'SALE',
                monthly_rate: parseFloat(row[27]) || 0,
                start_date_rent: row[28] === '---' ? null : row[28],
                next_due: row[29] === '---' ? null : row[29],
                st_yard: row[30],
                st_rent: row[31],
                st_rate: row[32],
                st_sales: row[33],
                st_amount: row[34],
                pending_balance: row[35] ? parseFloat(row[35].toString().replace('$', '').replace(/,/g, '')) || 0 : 0,
                email: row[36],
                truck_unit: row[37] === '---' ? null : row[37],
                trailer_unit: row[38] === '---' ? null : row[38],
                final_driver_pay: parseFloat(row[39]) || 0,
                yard_rate_paid: row[40] === true || row[40] === 'true',
                status: row[41] || 'PENDING_PAYMENT',
                has_trans: row[42] === 'YES' ? 'YES' : 'NO',
                has_sales: row[43] === 'YES' ? 'YES' : 'NO',
                rel_type: row[44] || '---',
                rel_condition: row[45] || '---',
                y_cash: row[46] === true || row[46] === 'true',
                r_cash: row[47] === true || row[47] === 'true',
                s_cash: row[48] === true || row[48] === 'true',
                take_tax: row[49] === true || row[49] === 'true',
                tax_percent: parseFloat(row[50]) || 0,
                hide_amounts: row[51] === true || row[51] === 'true',
                receipt_total_only: row[97] === true || row[97] === 'true',
                st_tax: row[52],
                qty: parseInt(row[53]) || 1,
                invoice_sent: row[57] || 'NO',
                container_source: row[58] || 'RELEASE',
                yard_item_id: row[59] || null,
                created_by: row[60] || null,
                closed_by: row[61] || '---',
                move_to_yard: row[62] === true || row[62] === 'true',
                booking_no: row[65] || '---',
                trans_cash_amt: parseFloat(row[66]) || 0,
                trans_bank_amt: parseFloat(row[67]) || 0,
                yard_cash_amt: parseFloat(row[68]) || 0,
                yard_bank_amt: parseFloat(row[69]) || 0,
                sales_cash_amt: parseFloat(row[70]) || 0,
                sales_bank_amt: parseFloat(row[71]) || 0,
                amount_cash_amt: parseFloat(row[72]) || 0,
                amount_bank_amt: parseFloat(row[73]) || 0,
                deduct_stock: row[74] !== null && row[74] !== undefined ? (row[74] === true || row[74] === 'true') : null,
                invoiced_services: row[75] || null,
                cash_collector: row[76] || 'office',
                driver_cash_held: parseFloat(row[77]) || 0,
                order_pdf_url: row[78] || null,
                order_pdf_name: row[79] || null,
                trans_extras: row[81] || '[]',
                trans_extras_rate: parseFloat(row[82]) || 0,
                st_trans_extra: row[83] || 'PEND',
                xe_cash: row[84] === true || row[84] === 'true'
            };
            if (row[87]) obj.stop_pay_plan = row[87];
            if (row[88]) obj.stop_pay_result = row[88];
            if (row[89]) obj.stop_pay_result_at = row[89];
            if (row[90]) obj.stop_pay_result_by = row[90];
            obj.used_grade = window.normalizeUsedGrade(row[45], row[91]) || null;
            const rs = parseInt(row[92], 10);
            if (rs >= 1 && rs <= 99) obj.route_stop = rs;
            obj.needs_delivery_proof = !(row[93] === false || row[93] === 'false' || row[93] === 0 || row[93] === '0');
            obj.driver_stop_done_at = row[94] || null;
            if (row[95]) obj.updated_by = row[95];
            if (row[96]) obj.edit_log = row[96];

            // Photos/signatures: only write them if this row actually loaded them.
            // A compact list query leaves these undefined so a later save cannot wipe proof.
            if (row[54] !== undefined) obj.signature = row[54] || '';
            if (row[55] !== undefined) obj.photos = Array.isArray(row[55]) ? row[55] : [];
            if (row[56] !== undefined) obj.signature_driver = row[56] || '';
            if (row[80] !== undefined) obj.order_pdf_signatures = Array.isArray(row[80]) ? row[80] : [];

            return obj;
        }

        /** Build release# → purchase prices map (shared by Profit + Inventory). */
        window.buildReleasePriceMap = function (releases) {
            const relMap = new Map();
            (releases || []).forEach(r => {
                if (!r || !r[0]) return;
                const rNo = r[0].toString().trim();
                const existing = relMap.get(rNo) || { p20: 0, p40: 0, p45: 0, seller: '---', city: '---' };
                relMap.set(rNo, {
                    p20: (parseFloat(r[8]) || 0) || existing.p20,
                    p40: (parseFloat(r[10]) || 0) || existing.p40,
                    p45: (parseFloat(r[12]) || 0) || existing.p45,
                    seller: r[13] || existing.seller || '---',
                    city: r[6] || existing.city || '---'
                });
            });
            return relMap;
        };

        /**
         * Resolve container purchase unit cost for a sale trip.
         * Yard/Storage sales may store an order# in release_no — traceback via yard item
         * → origin order → original trip → real release#, using tripsPool (full history).
         */
        window.resolveContainerPurchaseCost = function (row, relMap, tripsPool) {
            let relNo = (row[4] || '').toString().trim();
            const tripSize = (row[2] || '').toString();
            const map = relMap || new Map();

            if (relNo && relNo !== '---' && !map.has(relNo)) {
                const containerSource = (row[58] || 'RELEASE').toString();
                const yardItemId = (row[59] || '').toString();
                if ((containerSource === 'YARD' || containerSource === 'STORAGE') && yardItemId) {
                    const yardItems = window.getYardStockData ? window.getYardStockData() : [];
                    const yardItem = yardItems.find(y => String(y.id) === String(yardItemId));
                    if (yardItem && yardItem.origin_release) {
                        const originOrderNo = yardItem.origin_release.toString().trim();
                        const pool = tripsPool || window.inventoryDataCache || window.allTripsUnfiltered || window.currentTrips || [];
                        const originalTrip = pool.find(t =>
                            Array.isArray(t) &&
                            (t[5] || '').toString().trim() === originOrderNo
                        );
                        if (originalTrip) {
                            const foundRelNo = (originalTrip[4] || '').toString().trim();
                            if (foundRelNo && map.has(foundRelNo)) {
                                relNo = foundRelNo;
                            }
                        }
                    }
                }
            }

            const releaseData = map.get(relNo);
            let unitCost = 0;
            let seller = '---';
            if (releaseData) {
                seller = releaseData.seller || '---';
                if (tripSize.includes('20')) unitCost = releaseData.p20;
                else if (tripSize.includes('40')) unitCost = releaseData.p40;
                else if (tripSize.includes('45')) unitCost = releaseData.p45;
                if (unitCost === 0) {
                    unitCost = releaseData.p20 || releaseData.p40 || releaseData.p45 || 0;
                }
            }

            return { unitCost: unitCost || 0, relNo, seller, releaseData: releaseData || null };
        };

window.openCalendarDatePicker = function (id) {
    const el = document.getElementById(id);
    if (!el) return;
    try {
        if (typeof el.showPicker === 'function') el.showPicker();
        else el.focus();
    } catch (e) {
        el.focus();
    }
};

window.syncCalendarDateDisplay = function (id) {
    const dateEl = document.getElementById(id);
    const disp = document.getElementById(id + '-display');
    if (!dateEl || !disp) return;
    const iso = dateEl.value || '';
    if (!iso) {
        disp.value = '';
        return;
    }
    const formatted = window.formatDateMMDDYYYY(iso);
    disp.value = formatted === '---' ? '' : formatted;
};

function hookMdyDateValueSetter() {
    if (window._mdyValueHooked) return;
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (!desc || !desc.set || !desc.get) return;
    window._mdyValueHooked = true;
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
        configurable: true,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (v) {
            desc.set.call(this, v);
            if (this.dataset && this.dataset.mdyFilter && this.id) {
                window.syncCalendarDateDisplay(this.id);
            }
        }
    });
}

window.enhanceDateFilterInput = function (input) {
    if (!input || input.type !== 'date') return;
    hookMdyDateValueSetter();
    if (!input.id) {
        window._mdyAutoId = (window._mdyAutoId || 0) + 1;
        input.id = 'mdy-date-' + window._mdyAutoId;
    }
    if (input.dataset.mdyFilter === '1') {
        window.syncCalendarDateDisplay(input.id);
        return;
    }
    input.dataset.mdyFilter = '1';
    const id = input.id;
    const isReadonly = input.readOnly || input.disabled;

    if (document.getElementById(id + '-display')) {
        input.classList.add('calendar-date-native');
        window.syncCalendarDateDisplay(id);
        return;
    }

    const display = document.createElement('input');
    display.type = 'text';
    display.id = id + '-display';
    display.className = (input.className || '').replace('calendar-date-native', '').trim();
    display.placeholder = 'mm/dd/yyyy';
    display.readOnly = true;
    display.tabIndex = -1;
    display.style.boxSizing = 'border-box';
    ['width', 'height', 'padding', 'fontSize', 'fontWeight', 'border', 'borderRadius', 'background', 'color'].forEach((prop) => {
        if (input.style[prop]) display.style[prop] = input.style[prop];
    });
    if (!display.style.width) display.style.width = '100%';
    display.style.cursor = isReadonly ? 'not-allowed' : 'pointer';

    let wrap = input.parentElement;
    if (!wrap.classList.contains('calendar-date-wrap')) {
        const inner = document.createElement('div');
        inner.className = 'calendar-date-wrap';
        wrap.insertBefore(inner, input);
        inner.appendChild(display);
        inner.appendChild(input);
        wrap = inner;
    } else {
        wrap.insertBefore(display, input);
    }

    input.className = 'calendar-date-native';
    if (isReadonly) input.style.pointerEvents = 'none';
    const group = wrap.closest('.attendance-input-group') || wrap.closest('.form-group') || wrap.parentElement;
    if (group) group.classList.add('calendar-date-filter');

    if (!isReadonly) {
        wrap.addEventListener('click', function (e) {
            if (e) e.stopPropagation();
            window.openCalendarDatePicker(id);
        });
    }
    input.addEventListener('change', function () {
        window.syncCalendarDateDisplay(id);
    });
    window.syncCalendarDateDisplay(id);
};

window.enhanceAllDateFilters = function () {
    document.querySelectorAll('input[type="date"]').forEach(function (el) {
        window.enhanceDateFilterInput(el);
    });
};

if (!window._mdyDateObserver) {
    window._mdyDateObserver = new MutationObserver(function (mutations) {
        for (let i = 0; i < mutations.length; i++) {
            const nodes = mutations[i].addedNodes;
            for (let j = 0; j < nodes.length; j++) {
                const n = nodes[j];
                if (!n || n.nodeType !== 1) continue;
                if (n.matches && n.matches('input[type="date"]')) window.enhanceDateFilterInput(n);
                if (n.querySelectorAll) {
                    n.querySelectorAll('input[type="date"]').forEach(window.enhanceDateFilterInput);
                }
            }
        }
    });
}

function startMdyDateEnhancer() {
    window.enhanceAllDateFilters();
    if (document.body && !window._mdyDateObserverStarted) {
        window._mdyDateObserverStarted = true;
        window._mdyDateObserver.observe(document.body, { childList: true, subtree: true });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startMdyDateEnhancer);
} else {
    startMdyDateEnhancer();
}

(function setupOrderMoves() {
    const MOVE_RE = /⟦MOVE\|p:([^|]+)\|n:(\d+)⟧/;
    const PAY_RE = /⟦PAY\|([^⟧]*)⟧/;
    const COMM_RE = /⟦COMM\|([^⟧]*)⟧/;

    window.stripPayTag = function (note) {
        return String(note || '').replace(PAY_RE, '').replace(/\s+/g, ' ').trim();
    };

    window.parsePayMeta = function (note) {
        const m = String(note || '').match(PAY_RE);
        const out = {};
        if (!m) return out;
        String(m[1]).split('|').forEach(part => {
            const kv = part.split(':');
            if (kv.length === 2) out[kv[0]] = kv[1] === '1' || kv[1] === 'true';
        });
        return out;
    };

    window.stampPayNote = function (note, flags) {
        const clean = window.stripPayTag(note);
        const parts = [];
        Object.keys(flags || {}).forEach(k => {
            if (flags[k]) parts.push(k + ':1');
        });
        if (!parts.length) return clean || '---';
        const tag = `⟦PAY|${parts.join('|')}⟧`;
        if (!clean || clean === '---') return tag;
        return `${tag} ${clean}`;
    };

    window.stripCommTag = function (note) {
        return String(note || '').replace(COMM_RE, '').replace(/\s+/g, ' ').trim();
    };

    window.parseCommMeta = function (note) {
        const m = String(note || '').match(COMM_RE);
        if (!m) return {};
        try {
            const parsed = JSON.parse(decodeURIComponent(m[1]));
            return (parsed && typeof parsed === 'object') ? parsed : {};
        } catch (e) {
            return {};
        }
    };

    window.stampCommNote = function (note, commissions) {
        const clean = window.stripCommTag(note);
        if (!commissions || typeof commissions !== 'object' || !Object.keys(commissions).length) {
            return clean || '---';
        }
        const tag = `⟦COMM|${encodeURIComponent(JSON.stringify(commissions))}⟧`;
        if (!clean || clean === '---') return tag;
        return `${tag} ${clean}`;
    };

    window.stripMoveTag = function (note) {
        return String(note || '').replace(MOVE_RE, '').replace(PAY_RE, '').replace(COMM_RE, '').replace(/\s+/g, ' ').trim();
    };

    window.parseMoveMeta = function (note) {
        const m = String(note || '').match(MOVE_RE);
        if (!m) return { parentId: null, seq: 1 };
        return { parentId: m[1], seq: parseInt(m[2], 10) || 2 };
    };

    window.stampMoveNote = function (note, parentId, seq) {
        const pay = window.parsePayMeta(note);
        const comm = window.parseCommMeta ? window.parseCommMeta(note) : {};
        const clean = window.stripMoveTag(note);
        const tag = `⟦MOVE|p:${parentId}|n:${seq}⟧`;
        const withMove = clean ? `${tag} ${clean}` : tag;
        const withPay = window.stampPayNote(withMove, pay);
        return window.stampCommNote ? window.stampCommNote(withPay, comm) : withPay;
    };

    window.isFollowOnTrip = function (row) {
        if (!row) return false;
        return !!window.parseMoveMeta(row[25]).parentId;
    };

    // Builds lookup tables once so getMoveFamily() doesn't rescan the whole list for every
    // row (O(n) instead of O(n²) when rendering hundreds of orders).
    window.buildMoveFamilyIndex = function (trips) {
        const byId = new Map();
        const groups = new Map(); // parentId -> [rows of that family]
        (trips || []).forEach(t => {
            if (!t || !t[0]) return;
            if (!byId.has(t[0])) byId.set(t[0], t);
            const m = window.parseMoveMeta(t[25]);
            if (m.parentId) {
                if (!groups.has(m.parentId)) groups.set(m.parentId, []);
                groups.get(m.parentId).push(t);
            }
        });
        return { byId, groups };
    };

    window.getMoveFamily = function (tripId, trips, index) {
        if (index && index.byId) {
            const selfRow = index.byId.get(tripId);
            if (!selfRow) return { parentId: tripId, moves: [] };
            const selfMeta = window.parseMoveMeta(selfRow[25]);
            const parentId = selfMeta.parentId || tripId;
            const parentRow = index.byId.get(parentId);
            const followers = index.groups.get(parentId) || [];
            const moves = (parentRow ? [parentRow] : []).concat(followers.filter(t => t[0] !== parentId));
            // The parent move always goes first (0), followers are ordered by their sequence.
            moves.sort((a, b) => {
                const sa = (a[0] === parentId) ? 0 : (window.parseMoveMeta(a[25]).seq || 99);
                const sb = (b[0] === parentId) ? 0 : (window.parseMoveMeta(b[25]).seq || 99);
                return sa - sb;
            });
            return { parentId, moves };
        }
        const list = trips || window.currentTrips || [];
        const self = list.find(t => t && t[0] === tripId);
        if (!self) return { parentId: tripId, moves: [] };
        const meta = window.parseMoveMeta(self[25]);
        const parentId = meta.parentId || tripId;
        const moves = list.filter(t => {
            if (!t || !t[0]) return false;
            if (t[0] === parentId) return true;
            const m = window.parseMoveMeta(t[25]);
            return m.parentId === parentId;
        }).sort((a, b) => {
            const sa = (a[0] === parentId) ? 0 : (window.parseMoveMeta(a[25]).seq || 99);
            const sb = (b[0] === parentId) ? 0 : (window.parseMoveMeta(b[25]).seq || 99);
            return sa - sb;
        });
        return { parentId, moves };
    };

    window.getMoveSeq = function (row, parentId) {
        if (!row) return 1;
        if (row[0] === parentId) return 1;
        return window.parseMoveMeta(row[25]).seq || 2;
    };
})();
