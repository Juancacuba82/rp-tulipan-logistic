// --- PREVENT MOUSE WHEEL FROM CHANGING NUMBER INPUT VALUES ---
document.addEventListener('DOMContentLoaded', function () {
    document.addEventListener('wheel', function (e) {
        if (document.activeElement && document.activeElement.type === 'number') {
            document.activeElement.blur();
        }
    }, { passive: true });
    if (window.syncReceiptVisUi) window.syncReceiptVisUi();
});

// --- UI STATE FOR TRIP ENTRY ---
let editingIndex = null;
let editingTripDbId = null;
window.editingTripDbId = null;

function getTripArchiveButton() {
    return document.getElementById('btn-archive-order');
}

function setTripArchiveButton(opts) {
    const btn = getTripArchiveButton();
    if (!btn) return;
    const span = btn.querySelector('.btn-archive-order-label');
    if (opts.disabled !== undefined) btn.disabled = opts.disabled;
    if (opts.opacity !== undefined) btn.style.opacity = String(opts.opacity);
    if (opts.label !== undefined && span) span.textContent = opts.label;
    if (opts.isUpdate === true) btn.classList.add('btn-update');
    else if (opts.isUpdate === false) btn.classList.remove('btn-update');
    if (opts.title !== undefined) btn.title = opts.title || '';
}

function restoreTripArchiveButtonUI() {
    const isEdit = (editingIndex !== null);
    setTripArchiveButton({
        disabled: false,
        opacity: 1,
        label: isEdit ? 'Update order' : 'Archive Order',
        isUpdate: isEdit,
        title: isEdit ? 'Save changes to this trip' : 'Save trip to database'
    });
}
window.restoreTripArchiveButtonUI = restoreTripArchiveButtonUI;

// --- IMMEDIATE SYNC FOR EDIT MODE ---
        async function syncImmediate(fieldName, value) {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                console.warn("Student attempted syncImmediate (blocked)");
                return;
            }
            if (editingIndex === null) return;
            const tripId = editingTripDbId;
            if (!tripId) return;

            const isUUID = (str) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
            if (!isUUID(tripId)) {
                console.warn("syncImmediate blocked: Legacy ID detected. Please refresh and try again after migration.");
                return;
            }

            const paidFields = ['st_yard', 'st_rent', 'st_rate', 'st_sales', 'st_amount', 'st_tax', 'st_trans_extra'];
            if (paidFields.includes(fieldName) && typeof window.getTripArLockInfo === 'function') {
                const lock = window.getTripArLockInfo(tripId);
                if (lock.locked) {
                    alert(lock.banner || 'Esta orden tiene factura en Account. El pagado se cambia ahí.');
                    if (typeof window.applyCalendarArLock === 'function') window.applyCalendarArLock(tripId);
                    return;
                }
            }

            const updateData = {};
            updateData[fieldName] = value;
            if (fieldName === 'st_amount') updateData.paid = (value === 'PAID');

            // --- PAY VALIDATION LOGIC REMOVED (User manages status manually) ---
            // Status now depends strictly on the manual 'Status' toggle.
            if (fieldName === 'st_amount') updateData.paid = (value === 'PAID');

            try {
                await updateTrip(tripId, updateData);
                
                // Update local state instead of full reload.
                // Every cached pool must be updated or Billing keeps showing stale debt.
                const fieldMap = {
                    'st_yard': 30, 'st_rent': 31, 'st_rate': 32, 'st_sales': 33, 'st_amount': 34,
                    'take_tax': 49, 'st_tax': 52, 'hide_amounts': 51, 'receipt_total_only': 97,
                    'status': 41, 'paid': 34, // approximate
                    'st_trans_extra': 83, 'xe_cash': 84
                };
                const idx = fieldMap[fieldName];
                if (idx !== undefined) {
                    [window.currentTrips, window.combinedBillingTrips, window.allTripsUnfiltered, window.rentalInvoiceTrips]
                        .forEach(pool => {
                            if (!pool) return;
                            const localTrip = pool.find(t => t && t[0] === tripId);
                            if (localTrip) localTrip[idx] = value;
                        });
                }
                if (typeof window.renderBillingTable === 'function') window.renderBillingTable();

                // --- DOCUMENT PREVIEW SYNC ---
                if (window.currentDocTrip && window.currentDocTrip[0] === tripId) {
                    const updatedTrip = (window.currentTrips || []).find(t => t[0] === tripId);
                    if (updatedTrip) {
                        window.currentDocTrip = updatedTrip;
                        if (window.drawReceipt) window.drawReceipt();
                    }
                }
                
                // (local state already updated above)
            } catch (err) {
                console.error("Immediate sync failed:", err);
                alert("DATABASE ERROR: " + (err.message || "Failed to sync field " + fieldName));
            }
        }
        window.syncImmediate = syncImmediate;

        window.syncReceiptVisUi = function () {
            const show = document.getElementById('in-hideamounts');
            const totalOnly = document.getElementById('in-receipt-total-only');
            if (!show || !totalOnly) return;
            totalOnly.disabled = !show.checked;
            if (totalOnly.parentElement) totalOnly.parentElement.style.opacity = show.checked ? '1' : '0.45';
        };

        function patchNeedsProofLocal(tripId, needed) {
            [window.currentTrips, window.allTripsUnfiltered, window.docsTripsCache, window.combinedBillingTrips]
                .forEach(pool => {
                    if (!pool) return;
                    const row = pool.find(t => t && t[0] === tripId);
                    if (row) row[93] = needed;
                });
            if (window.currentDocTrip && window.currentDocTrip[0] === tripId) {
                window.currentDocTrip[93] = needed;
            }
        }

        window.syncNeedsDeliveryProof = async function (checked) {
            const needed = !!checked;
            const tripId = editingTripDbId;
            if (!tripId || !db) return;
            try {
                const { error } = await db.from('trips').update({ needs_delivery_proof: needed }).eq('trip_id', tripId);
                if (error) throw error;
                patchNeedsProofLocal(tripId, needed);
                if (typeof window.syncDriverStartUI === 'function') window.syncDriverStartUI();
                if (window.showToast) {
                    window.showToast(needed ? 'Photos & signatures required' : 'No photos/signatures on this trip', 'success');
                }
            } catch (err) {
                console.error('syncNeedsDeliveryProof', err);
                const box = document.getElementById('in-needs-proof');
                if (box) box.checked = !needed;
                const msg = (err && err.message) || String(err);
                if (/needs_delivery_proof/i.test(msg)) {
                    alert('Run supabase-delivery-proof.sql in Supabase (and reload the API schema if asked), then try again.');
                } else {
                    alert('Could not save proof setting: ' + msg);
                }
            }
        };

        window.syncRateSplitPaid = async function () {
            const tripId = editingTripDbId;
            const cashPaid = !!document.getElementById('in-rate-cash-paid')?.checked;
            const bankPaid = !!document.getElementById('in-rate-bank-paid')?.checked;
            const both = cashPaid && bankPaid;
            const ratePaidEl = document.getElementById('in-ratepaid');
            if (ratePaidEl) ratePaidEl.checked = both;
            const stVal = both ? 'PAID' : 'PEND';
            if (!tripId) return;
            const pools = [window.currentTrips, window.combinedBillingTrips, window.allTripsUnfiltered, window.rentalInvoiceTrips];
            let note = '';
            pools.forEach(pool => {
                if (!pool) return;
                const localTrip = pool.find(t => t && t[0] === tripId);
                if (localTrip) {
                    localTrip[32] = stVal;
                    if (window.stampPayNote) localTrip[25] = window.stampPayNote(localTrip[25], { tc: cashPaid, tb: bankPaid });
                    note = localTrip[25];
                }
            });
            if (!note && window.stampPayNote) {
                const raw = document.getElementById('in-note')?.value || '';
                note = window.stampPayNote(raw, { tc: cashPaid, tb: bankPaid });
            }
            try {
                await updateTrip(tripId, { note: note, st_rate: stVal });
                if (typeof window.renderBillingTable === 'function') window.renderBillingTable();
                if (window.currentDocTrip && window.currentDocTrip[0] === tripId && window.drawReceipt) {
                    const updatedTrip = (window.currentTrips || []).find(t => t[0] === tripId);
                    if (updatedTrip) {
                        window.currentDocTrip = updatedTrip;
                        window.drawReceipt();
                    }
                }
            } catch (err) {
                console.error('Split paid sync failed:', err);
                alert('DATABASE ERROR: ' + (err.message || 'Failed to save split paid'));
            }
        };

        const CALENDAR_PAID_CHECK_IDS = ['in-yardpaid', 'in-rentpaid', 'in-ratepaid', 'in-salespaid', 'in-amountpaid', 'in-taxpaid', 'in-rate-cash-paid', 'in-rate-bank-paid', 'in-trans-extrapaid'];

        window.applyCalendarArLock = async function (tripId) {
            const banner = document.getElementById('cal-ar-invoice-banner');
            if (!tripId) {
                CALENDAR_PAID_CHECK_IDS.forEach(id => {
                    const el = document.getElementById(id);
                    if (el) {
                        el.disabled = false;
                        el.title = 'Mark as paid';
                    }
                });
                if (banner) {
                    banner.style.display = 'none';
                    banner.textContent = '';
                }
                return;
            }
            if (typeof window.loadReceivables === 'function' && !window._recvLoadedOnce) {
                await window.loadReceivables();
            }
            const info = typeof window.getTripArLockInfo === 'function'
                ? window.getTripArLockInfo(tripId)
                : { locked: false, invoices: [] };
            const row = (window.currentTrips || []).find(t => t && String(t[0]) === String(tripId));
            const paidMap = {
                'in-yardpaid': 30, 'in-rentpaid': 31, 'in-ratepaid': 32,
                'in-salespaid': 33, 'in-amountpaid': 34, 'in-taxpaid': 52,
                'in-trans-extrapaid': 83
            };
            CALENDAR_PAID_CHECK_IDS.forEach(id => {
                const el = document.getElementById(id);
                if (!el) return;
                el.disabled = !!info.locked;
                el.title = info.locked ? (info.banner || 'Pagado se controla en Account') : 'Mark as paid';
                if (row && paidMap[id] !== undefined) {
                    el.checked = row[paidMap[id]] === 'PAID';
                }
            });
            if (!info.locked && document.getElementById('in-rate-pay-method')?.value === 'split') {
                const mainPaid = document.getElementById('in-ratepaid');
                if (mainPaid) {
                    mainPaid.disabled = true;
                    mainPaid.title = 'Use PAID next to Cash and Bank';
                }
            }
            if (banner) {
                if (info.invoices && info.invoices.length) {
                    banner.style.display = 'block';
                    banner.textContent = info.banner;
                    banner.style.background = info.open ? '#fef2f2' : '#ecfdf5';
                    banner.style.color = info.open ? '#991b1b' : '#166534';
                    banner.style.border = info.open ? '1px solid #fecaca' : '1px solid #bbf7d0';
                } else {
                    banner.style.display = 'none';
                    banner.textContent = '';
                }
            }
        };

        window.calendarArOrderCellHtml = function (orderText, tripId, tripRow) {
            const order = (orderText === undefined || orderText === null) ? '' : String(orderText);
            const safe = order.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            let html = `<span class="cal-order-no" style="display:block;text-align:center;">${safe}</span>`;
            if (tripId && typeof window.getTripArLockInfo === 'function') {
                const arInfo = window.getTripArLockInfo(tripId);
                if (arInfo && arInfo.invoices && arInfo.invoices.length) {
                    const color = arInfo.open ? '#b91c1c' : '#15803d';
                    const bg = arInfo.open ? '#fee2e2' : '#dcfce7';
                    html += `<span class="cal-ar-badge" style="display:block;margin:3px auto 0;font-size:0.62rem;font-weight:800;padding:1px 6px;border-radius:999px;background:${bg};color:${color};width:fit-content;text-align:center;user-select:none;-webkit-user-select:none;">AR ${arInfo.statusText}</span>`;
                }
            }
            if (tripId && typeof window.getMoveFamily === 'function') {
                const fam = window.getMoveFamily(tripId);
                if (fam.moves && fam.moves.length > 1) {
                    const pending = fam.moves.filter(m => {
                        const st = (m[41] || '').toUpperCase();
                        return st !== 'COMPLETE' && st !== 'PAID';
                    });
                    const label = pending.length
                        ? `${fam.moves.length} moves · ${pending.length} left`
                        : `${fam.moves.length} moves`;
                    html += `<span class="cal-move-badge" style="display:block;margin:3px auto 0;font-size:0.62rem;font-weight:800;padding:1px 6px;border-radius:999px;background:#ffedd5;color:#9a3412;width:fit-content;text-align:center;">${label}</span>`;
                }
            }
            return `<div class="cal-order-cell" style="display:flex;flex-direction:column;align-items:center;text-align:center;">${html}</div>`;
        };

        window.nextDayConfirmBadgeHtml = function (row) {
            const st = String(row && row[98] || '').toLowerCase();
            if (!st) return '';
            const styles = {
                sent: { bg: '#ffedd5', fg: '#9a3412', label: 'AWAITING' },
                yes: { bg: '#dcfce7', fg: '#166534', label: 'OK TMW' },
                no: { bg: '#fee2e2', fg: '#991b1b', label: 'ABORTED' }
            };
            const s = styles[st];
            if (!s) return '';
            return `<span class="cal-nextday-badge" style="display:block;margin:4px auto 0;font-size:0.65rem;font-weight:800;padding:2px 7px;border-radius:999px;background:${s.bg};color:${s.fg};letter-spacing:0.04em;width:fit-content;">${s.label}</span>`;
        };

        window.calendarDateCellHtml = function (dateText, row) {
            const safe = String(dateText == null ? '' : dateText).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const badge = window.nextDayConfirmBadgeHtml ? window.nextDayConfirmBadgeHtml(row) : '';
            if (!badge) return safe;
            return `<div style="display:flex;flex-direction:column;align-items:center;text-align:center;">${safe}${badge}</div>`;
        };

        window.syncNextDayConfirmBanner = function (row) {
            const el = document.getElementById('next-day-confirm-banner');
            if (!el) return;
            const st = String(row && row[98] || '').toLowerCase();
            if (!st) {
                el.style.display = 'none';
                el.textContent = '';
                return;
            }
            if (st === 'yes') {
                el.style.display = 'block';
                el.style.background = '#dcfce7';
                el.style.color = '#166534';
                el.style.border = '1px solid #86efac';
                el.textContent = 'Cliente confirmó YES — ok para mañana.';
            } else if (st === 'no') {
                el.style.display = 'block';
                el.style.background = '#fee2e2';
                el.style.color = '#991b1b';
                el.style.border = '1px solid #fecaca';
                el.textContent = 'Cliente tocó NO — se vació el driver.';
            } else if (st === 'sent') {
                el.style.display = 'block';
                el.style.background = '#ffedd5';
                el.style.color = '#9a3412';
                el.style.border = '1px solid #fdba74';
                el.textContent = 'Correo de confirmación enviado — esperando YES/NO.';
            } else {
                el.style.display = 'none';
                el.textContent = '';
            }
        };

        function showAppNotice(message, type) {
            const kind = type || 'success';
            const colors = {
                success: { bg: '#ecfdf5', bd: '#34d399', fg: '#065f46' },
                error: { bg: '#fef2f2', bd: '#f87171', fg: '#991b1b' },
                warning: { bg: '#fff7ed', bd: '#fb923c', fg: '#9a3412' }
            };
            const c = colors[kind] || colors.success;
            let el = document.getElementById('calendar-app-notice');
            if (!el) {
                el = document.createElement('div');
                el.id = 'calendar-app-notice';
                document.body.appendChild(el);
            }
            el.style.cssText = `position:fixed;top:18px;left:50%;transform:translateX(-50%);z-index:100050;background:${c.bg};color:${c.fg};border:2px solid ${c.bd};border-radius:12px;padding:14px 22px;font-weight:800;font-size:1.05rem;box-shadow:0 12px 30px rgba(0,0,0,0.18);max-width:min(520px,92vw);text-align:center;font-family:Outfit,sans-serif;`;
            el.textContent = message;
            el.style.display = 'block';
            clearTimeout(el._hide);
            el._hide = setTimeout(() => { el.style.display = 'none'; }, (kind === 'error' || kind === 'warning') ? 8000 : 2800);
        }
        window.showAppNotice = showAppNotice;

        function showAppConfirm(opts) {
            return new Promise((resolve) => {
                let el = document.getElementById('calendar-app-confirm');
                if (!el) {
                    el = document.createElement('div');
                    el.id = 'calendar-app-confirm';
                    el.className = 'simple-modal';
                    el.style.zIndex = '100060';
                    el.innerHTML = `
                        <div class="modal-content" style="width:min(440px,92vw);border-top:5px solid #ea580c;padding:0;">
                            <div style="padding:22px 22px 8px;">
                                <h3 id="calendar-app-confirm-title" style="margin:0 0 10px;font-size:1.15rem;font-weight:800;color:#1e293b;"></h3>
                                <p id="calendar-app-confirm-text" style="margin:0;font-size:0.95rem;font-weight:600;color:#334155;line-height:1.45;"></p>
                            </div>
                            <div style="display:flex;gap:10px;justify-content:flex-end;padding:16px 22px 20px;">
                                <button type="button" id="calendar-app-confirm-no" style="padding:10px 16px;border-radius:8px;border:1px solid #cbd5e1;background:#f8fafc;font-weight:800;cursor:pointer;color:#334155;">Cancelar</button>
                                <button type="button" id="calendar-app-confirm-yes" style="padding:10px 16px;border-radius:8px;border:none;background:#ea580c;color:#fff;font-weight:800;cursor:pointer;">Continuar</button>
                            </div>
                        </div>`;
                    document.body.appendChild(el);
                    el.addEventListener('click', (e) => {
                        if (e.target === el && el._resolve) {
                            el.style.display = 'none';
                            const r = el._resolve;
                            el._resolve = null;
                            r(false);
                        }
                    });
                    document.getElementById('calendar-app-confirm-no').addEventListener('click', () => {
                        el.style.display = 'none';
                        const r = el._resolve;
                        el._resolve = null;
                        if (r) r(false);
                    });
                    document.getElementById('calendar-app-confirm-yes').addEventListener('click', () => {
                        el.style.display = 'none';
                        const r = el._resolve;
                        el._resolve = null;
                        if (r) r(true);
                    });
                }
                if (el._resolve) el._resolve(false);
                document.getElementById('calendar-app-confirm-title').textContent = (opts && opts.title) || 'Confirmar';
                document.getElementById('calendar-app-confirm-text').textContent = (opts && opts.text) || '';
                el._resolve = resolve;
                el.style.display = 'flex';
            });
        }
        window.showAppConfirm = showAppConfirm;

        // Changes releases.total_stock by a delta using the REAL value in the database
        // (never the cached copy) and only writes if nobody changed it in between.
        // Retries a few times so two saves at once cannot overwrite each other.
        window.applyReleaseStockDelta = async function (releaseId, change, cacheRow) {
            if (!releaseId || !change) return null;
            for (let attempt = 0; attempt < 5; attempt++) {
                const { data, error } = await db.from('releases').select('total_stock').eq('id', releaseId).single();
                if (error) throw error;
                const rawCurrent = data ? data.total_stock : null;
                const current = parseInt(rawCurrent) || 0;
                const next = Math.max(0, current + change);
                let q = db.from('releases').update({ total_stock: next }).eq('id', releaseId);
                q = (rawCurrent === null || rawCurrent === undefined) ? q.is('total_stock', null) : q.eq('total_stock', rawCurrent);
                const { data: updated, error: upErr } = await q.select('id');
                if (upErr) throw upErr;
                if (updated && updated.length > 0) {
                    if (cacheRow) cacheRow[14] = next;
                    return next;
                }
            }
            throw new Error('Release stock kept changing while saving. Please check the release stock.');
        };

        function calendarPersonLabel(emailOrName) {
            const raw = (emailOrName || '').toString().trim();
            if (!raw || raw === '---') return '';
            const map = window.globalUserNameMap || {};
            return map[raw.toLowerCase()] || map[raw] || raw;
        }

        function tripCreatorEmail(row) {
            const created = String((row && row[60]) || '').trim();
            if (created && created !== '---') return created;
            const emp = String((row && row[61]) || '').trim();
            return (emp && emp !== '---') ? emp : '';
        }
        window.tripCreatorEmail = tripCreatorEmail;

        function tripEmployeeDisplay(row) {
            const emailVal = tripCreatorEmail(row);
            if (!emailVal) return '---';
            const name = window.globalUserNameMap ? window.globalUserNameMap[emailVal.toLowerCase()] : null;
            return name || (emailVal.includes('@') ? emailVal.split('@')[0].toUpperCase() : emailVal.toUpperCase());
        }

        function showCalendarCautionDialog({ title, message, items, groups, confirmLabel, cancelLabel }) {
            return new Promise((resolve) => {
                const existing = document.getElementById('calendar-caution-modal');
                if (existing) existing.remove();

                const wrap = document.createElement('div');
                wrap.id = 'calendar-caution-modal';
                wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.72);display:flex;align-items:center;justify-content:center;z-index:100000;font-family:Outfit,sans-serif;padding:16px;';

                const groupHtml = (groups || []).map((g) => (
                    `<li style="margin-bottom:12px;color:#7c2d12;line-height:1.45;font-weight:700;font-size:1.02rem;"><span style="display:block;font-size:0.78rem;letter-spacing:0.06em;text-transform:uppercase;color:#c2410c;margin-bottom:2px;">${g.label}</span>${(g.list || []).join(', ')}</li>`
                )).join('');
                const listHtml = groupHtml || (items || []).map((item) => (
                    `<li style="margin-bottom:10px;color:#9a3412;line-height:1.5;font-weight:600;">${item}</li>`
                )).join('');

                wrap.innerHTML = `
                    <div role="dialog" aria-modal="true" style="background:#fff7ed;border:3px solid #ea580c;border-radius:18px;max-width:560px;width:100%;box-shadow:0 25px 50px -12px rgba(0,0,0,0.45);overflow:hidden;">
                        <div style="padding:26px 26px 10px;">
                            <div style="display:flex;gap:14px;align-items:flex-start;">
                                <div style="width:52px;height:52px;border-radius:999px;background:#ffedd5;display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                                    <i class="fas fa-exclamation-triangle" style="color:#ea580c;font-size:1.45rem;"></i>
                                </div>
                                <div>
                                    <h2 style="margin:0 0 8px;font-size:1.45rem;color:#9a3412;font-weight:900;line-height:1.2;">${title}</h2>
                                    ${message ? `<p style="margin:0;font-size:1rem;color:#c2410c;line-height:1.45;font-weight:700;">${message}</p>` : ''}
                                </div>
                            </div>
                            ${listHtml ? `<ul style="margin:18px 0 0;padding-left:22px;">${listHtml}</ul>` : ''}
                        </div>
                        <div style="padding:18px 24px 24px;display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;">
                            <button type="button" id="calendar-caution-review" style="padding:12px 18px;background:#0f172a;color:white;border:none;border-radius:8px;font-weight:800;cursor:pointer;font-size:0.95rem;">${cancelLabel || 'Review order'}</button>
                            <button type="button" id="calendar-caution-save" style="padding:12px 18px;background:#ea580c;color:#fff;border:none;border-radius:8px;font-weight:800;cursor:pointer;font-size:0.95rem;">${confirmLabel || 'Save anyway'}</button>
                        </div>
                    </div>`;

                document.body.appendChild(wrap);

                const close = (ok) => {
                    wrap.remove();
                    resolve(ok);
                };
                wrap.querySelector('#calendar-caution-review')?.addEventListener('click', () => close(false));
                wrap.querySelector('#calendar-caution-save')?.addEventListener('click', () => close(true));
                wrap.addEventListener('click', (e) => { if (e.target === wrap) close(false); });
                const onKey = (e) => {
                    if (e.key === 'Escape') {
                        document.removeEventListener('keydown', onKey);
                        close(false);
                    }
                };
                document.addEventListener('keydown', onKey);
            });
        }

        function collectOrderMissingFields() {
            const on = (id) => !!document.getElementById(id)?.checked;
            const groups = [];
            const add = (label, list) => { if (list.length) groups.push({ label, list }); };
            const yardOn = on('in-flag1');
            const transOn = on('in-flag2');
            const salesOn = on('in-flag3');
            const storageOn = on('in-move-to-yard');
            const rentOn = on('in-move-to-rentals');
            const common = [];
            if (orderReviewFieldEmpty('in-date')) common.push('Date');
            if (orderReviewHybridEmpty('in-size-sel', 'in-size')) common.push('Size');
            if (!yardOn && !transOn && !salesOn && !storageOn && !rentOn) common.push('a service');
            add('Order', common);
            if (yardOn) {
                const miss = [];
                const items = Array.from(document.querySelectorAll('#yard-services-list .yard-service-row')).map((r) => ({
                    desc: (r.querySelector('.ys-desc')?.value || '').trim(),
                    price: parseFloat(r.querySelector('.ys-price')?.value || '0') || 0
                })).filter((it) => it.desc || it.price > 0);
                if (!items.length && orderReviewMoneyEmpty(document.getElementById('in-yardrate')?.value)) miss.push('service and price');
                else if (items.some((it) => !it.desc)) miss.push('service name');
                else if (items.some((it) => it.price <= 0) && orderReviewMoneyEmpty(document.getElementById('in-yardrate')?.value)) miss.push('price');
                if (orderReviewFieldEmpty('in-ncont')) miss.push('N. Cont');
                add('Yard', miss);
            }
            if (transOn) {
                const miss = [];
                if (orderReviewHybridEmpty('in-pickup-sel', 'in-pickup')) miss.push('Pickup');
                if (orderReviewHybridEmpty('in-delivery-sel', 'in-delivery')) miss.push('Delivery');
                if (orderReviewFieldEmpty('in-city')) miss.push('City');
                if (orderReviewFieldEmpty('in-company')) miss.push('Company');
                const statusVal = (document.getElementById('in-status-toggle')?.value || 'PENDING_PAYMENT').toUpperCase();
                const completing = (statusVal === 'COMPLETE' || statusVal === 'PAID');
                if (completing && orderReviewFieldEmpty('in-driver')) miss.push('Driver');
                if (orderReviewMoneyEmpty(document.getElementById('in-rate')?.value)) miss.push('Trans. Price');
                if (orderReviewFieldEmpty('in-ncont')) miss.push('N. Cont');
                add('Transport', miss);
            }
            if (salesOn && !rentOn) {
                const miss = [];
                if (orderReviewMoneyEmpty(document.getElementById('in-sales')?.value)) miss.push('Sales Price');
                if (orderReviewHybridEmpty('in-customer-sel', 'in-customer')) miss.push('Customer');
                if (orderReviewFieldEmpty('in-ncont')) miss.push('N. Cont');
                add('Sales', miss);
            }
            if (storageOn) {
                const miss = [];
                if (orderReviewMoneyEmpty(document.getElementById('in-priceperday')?.value)) miss.push('Price / day');
                if (orderReviewMoneyEmpty(document.getElementById('in-liftcost')?.value)) miss.push('Lift');
                if (orderReviewFieldEmpty('in-ncont')) miss.push('N. Cont');
                add('Storage', miss);
            }
            if (rentOn) {
                const miss = [];
                if (orderReviewMoneyEmpty(document.getElementById('in-rent-price')?.value)) miss.push('Rent Price');
                if (orderReviewHybridEmpty('in-customer-sel', 'in-customer')) miss.push('Customer');
                if (orderReviewFieldEmpty('in-ncont')) miss.push('N. Cont');
                add('Rent', miss);
            }
            return groups;
        }

        const ORDER_SERVICE_COMMISSION = {
            yard: { label: 'Yard', profitLine: 'rpt_yard' },
            transport: { label: 'Transport', profitLine: 'rpt_transportation' },
            sales: { label: 'Sales', profitLine: 'rpt_sales' },
            storage: { label: 'Storage', profitLine: 'rpt_yard' },
            rent: { label: 'Rent', profitLine: 'rpt_sales' }
        };

        function orderCommissionNote(tripId, orderNo, serviceKey, fromCrm) {
            const crmBit = fromCrm ? ' / crm' : '';
            return `Auto-generated from order ${orderNo || '---'} (trip ${tripId} / service:${serviceKey}${crmBit})`;
        }

        function isInternalTeamCommissionPayee(payee) {
            const n = String(payee || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
            if (!n) return false;
            if (n.includes('ISABELLA') || n.includes('ISABELA')) return true;
            if (n.includes('BIANCA') || n.includes('BRENDA')) return true;
            if (n.includes('JUANCA') || (n.includes('JUAN') && (n.includes('CARLO') || n.includes('CATHALIA')))) return true;
            return false;
        }

        function commissionNoteIsCrm(note) {
            return /\/ crm\b/i.test(String(note || '')) || /\bCRM\b/i.test(String(note || ''));
        }

        function crmCommissionTargetKey(flags) {
            const sales = !!(flags && flags.sales);
            const rent = !!(flags && flags.rent);
            const transport = !!(flags && flags.transport);
            if (sales && !rent) return 'sales';
            if (transport) return 'transport';
            return null;
        }

        function crmTargetFromForm() {
            return crmCommissionTargetKey({
                sales: !!document.getElementById('in-flag3')?.checked,
                rent: !!document.getElementById('in-move-to-rentals')?.checked,
                transport: !!document.getElementById('in-flag2')?.checked
            });
        }

        function sanitizeOrderCommissions(raw, crmTeamAllowed, crmTargetKey) {
            const out = {};
            const target = crmTargetKey || null;
            Object.keys(ORDER_SERVICE_COMMISSION).forEach((key) => {
                const c = raw && raw[key];
                if (!c || !c.has) {
                    out[key] = { has: false };
                    return;
                }
                const payee = String(c.payee || '').trim();
                const crmOk = (key === 'sales' || key === 'transport');
                const fromCrm = !!(c.fromCrm || (crmTeamAllowed && target === key)) && crmOk;
                if (isInternalTeamCommissionPayee(payee) && !fromCrm) {
                    out[key] = { has: false };
                    return;
                }
                out[key] = {
                    has: true,
                    amount: c.amount,
                    payee,
                    paymentMethod: (c.paymentMethod === 'bank') ? 'bank' : 'cash',
                    fromCrm
                };
            });
            return out;
        }

        function serviceKeyFromCommissionNote(note, description) {
            const m = String(note || '').match(/service:([a-z]+)/i);
            if (m && ORDER_SERVICE_COMMISSION[m[1].toLowerCase()]) return m[1].toLowerCase();
            const d = String(description || '').toLowerCase();
            for (const key of Object.keys(ORDER_SERVICE_COMMISSION)) {
                const label = ORDER_SERVICE_COMMISSION[key].label.toLowerCase();
                if (d.includes(`— ${label}`) || d.includes(`- ${label}`) || d.includes(` ${label} `)) return key;
            }
            return 'sales';
        }

        function normalizeCommissionDraft(raw) {
            const out = {};
            Object.keys(ORDER_SERVICE_COMMISSION).forEach((key) => {
                const c = raw && raw[key];
                if (!c) return;
                out[key] = {
                    has: !!(c.has),
                    amount: c.has ? (c.amount || '') : '',
                    payee: c.has ? (c.payee || '') : '',
                    paymentMethod: (c.paymentMethod === 'bank') ? 'bank' : 'cash',
                    fromCrm: !!(c.fromCrm)
                };
            });
            return out;
        }

        function commissionDraftFromTripNote(note) {
            return normalizeCommissionDraft(window.parseCommMeta ? window.parseCommMeta(note) : {});
        }

        function priorMapFromCommissionDraft(draft) {
            const map = {};
            Object.keys(draft || {}).forEach((key) => {
                const c = draft[key];
                if (!c) return;
                const meta = ORDER_SERVICE_COMMISSION[key] || ORDER_SERVICE_COMMISSION.sales;
                map[key] = {
                    choice: c.has ? 'yes' : 'no',
                    amount: c.amount,
                    description: c.payee ? `Commission — --- — ${meta.label} — ${c.payee}` : `Commission — --- — ${meta.label}`,
                    payment_method: c.paymentMethod || 'cash',
                    fromCrm: !!c.fromCrm
                };
            });
            return map;
        }

        function crmPhoneDigits(raw) {
            return String(raw || '').replace(/\D/g, '');
        }

        /** Last-10 US keys from fields like "813-928-3650 - SHAWN WALTERS". */
        function crmNationalPhoneKeys(raw) {
            const keys = new Set();
            const text = String(raw || '');
            const chunks = text.match(/\+?1?[\s.(-]*\d{3}[\s.)-]*\d{3}[\s.-]*\d{4}/g) || [];
            for (const c of chunks) {
                let d = c.replace(/\D/g, '');
                if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
                if (d.length >= 10) keys.add(d.slice(-10));
            }
            const all = crmPhoneDigits(text);
            if (all.length >= 10) {
                let d = all;
                if (d.length === 11 && d.startsWith('1')) d = d.slice(1);
                keys.add(d.slice(-10));
            }
            if (all.length >= 11) keys.add(all.slice(-10));
            return [...keys];
        }

        function crmPhonesMatch(a, b) {
            const ka = crmNationalPhoneKeys(a);
            const kb = crmNationalPhoneKeys(b);
            return ka.some((k) => kb.includes(k));
        }

        function crmNormName(raw) {
            const folded = String(raw || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            return folded.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        }

        function crmLevenshtein(a, b) {
            const s = String(a || '');
            const t = String(b || '');
            const m = [];
            for (let i = 0; i <= s.length; i++) {
                m[i] = [i];
                for (let j = 1; j <= t.length; j++) {
                    m[i][j] = i === 0 ? j : Math.min(
                        m[i - 1][j] + 1,
                        m[i][j - 1] + 1,
                        m[i - 1][j - 1] + (s[i - 1] === t[j - 1] ? 0 : 1)
                    );
                }
            }
            return m[s.length][t.length];
        }

        /** Sean Walters vs SHAWN WALTERS in phone field. */
        function crmNamesLoose(a, b) {
            const na = crmNormName(a);
            const nb = crmNormName(b);
            if (!na || !nb) return false;
            if (na === nb) return true;
            if (na.includes(nb) || nb.includes(na)) return true;
            const ta = na.split(' ');
            const tb = nb.split(' ');
            const lastA = ta[ta.length - 1];
            const lastB = tb[tb.length - 1];
            if (lastA.length < 4 || lastA !== lastB) return false;
            const fa = ta[0];
            const fb = tb[0];
            if (fa === fb) return true;
            if (fa.startsWith(fb) || fb.startsWith(fa)) return true;
            return crmLevenshtein(fa, fb) <= 2;
        }

        function crmOrderNameCandidates() {
            const custSel = document.getElementById('in-customer-sel');
            const custMan = document.getElementById('in-customer');
            const customer = ((custMan && custMan.style.display !== 'none') ? custMan.value : (custSel ? custSel.value : '') || '');
            const phoneField = document.getElementById('in-phone')?.value || '';
            const fromPhone = phoneField.replace(/[\d+().\-]/g, ' ').replace(/\s+/g, ' ').trim();
            return [customer, fromPhone].filter((s) => s && s !== '---');
        }

        function crmOrderPhoneHaystack() {
            const custSel = document.getElementById('in-customer-sel');
            const custMan = document.getElementById('in-customer');
            const name = ((custMan && custMan.style.display !== 'none') ? custMan.value : (custSel ? custSel.value : '') || '');
            return [
                document.getElementById('in-phone')?.value || '',
                name,
                document.getElementById('in-note')?.value || '',
                document.getElementById('in-email')?.value || '',
            ].join(' | ');
        }

        async function findCrmSaleCloseForOrder(tripId) {
            if (tripId && typeof db !== 'undefined') {
                try {
                    const { data, error } = await db.from('crm_sale_closes')
                        .select('id,agent_name,amount,customer_name,phone_digits,closed_at,applied_at,trip_id')
                        .eq('trip_id', String(tripId))
                        .order('closed_at', { ascending: false })
                        .limit(1);
                    if (!error && data && data[0]) return data[0];
                } catch (err) {
                    console.warn('CRM sale close by trip:', err);
                }
            }
            return findPendingCrmSaleClose();
        }

        async function findPendingCrmSaleClose() {
            if (typeof db === 'undefined') return null;
            const hay = crmOrderPhoneHaystack();
            const keys = crmNationalPhoneKeys(hay);
            // Strict: only exact 10-digit phone match. Never match by name (false commissions).
            if (!keys.length) return null;
            try {
                const { data, error } = await db.from('crm_sale_closes')
                    .select('id,agent_name,amount,customer_name,phone_digits,closed_at')
                    .is('applied_at', null)
                    .not('phone_digits', 'is', null)
                    .order('closed_at', { ascending: false })
                    .limit(300);
                if (error) throw error;
                const rows = data || [];
                return rows.find((r) => crmNationalPhoneKeys(r.phone_digits).some((k) => keys.includes(k))) || null;
            } catch (err) {
                console.warn('CRM sale close lookup:', err);
            }
            return null;
        }

        async function findOrderCommissionExpenses(tripId) {
            if (!tripId || typeof db === 'undefined') return [];
            try {
                const { data, error } = await db.from('expenses')
                    .select('id, amount, description, note, payment_method, date, profit_line')
                    .eq('category', 'COMMISSION')
                    .ilike('note', `%trip ${tripId}%`)
                    .or('is_deleted.eq.false,is_deleted.is.null')
                    .limit(20);
                if (error) throw error;
                return data || [];
            } catch (err) {
                console.warn('Could not load existing commission expense:', err);
                return [];
            }
        }

        function commissionsByService(rows) {
            const map = {};
            (rows || []).forEach((row) => {
                const key = serviceKeyFromCommissionNote(row.note, row.description);
                if (!map[key]) map[key] = row;
            });
            return map;
        }

        async function removeCommissionExpense(existing) {
            if (!existing || !existing.id) return;
            await db.from('expenses').update({
                is_deleted: true,
                deleted_at: new Date().toISOString(),
                deleted_by: window.userEmail || null
            }).eq('id', existing.id);
            if (window.syncExpenseToLedger) window.syncExpenseToLedger({ id: existing.id }, 'delete');
            if (Array.isArray(window.currentExpenses)) {
                window.currentExpenses = window.currentExpenses.filter(row => row[5] !== existing.id);
            }
        }

        async function upsertCommissionExpense({ tripId, orderNo, date, serviceKey, commission, existing }) {
            const meta = ORDER_SERVICE_COMMISSION[serviceKey] || ORDER_SERVICE_COMMISSION.sales;
            const has = !!(commission && commission.has);
            const amount = has ? (parseFloat(commission.amount) || 0) : 0;
            const payee = (commission && commission.payee) ? String(commission.payee).trim() : '';
            const pm = (commission && commission.paymentMethod === 'bank') ? 'bank' : 'cash';
            const fromCrm = !!(commission && commission.fromCrm) || commissionNoteIsCrm(existing && existing.note);
            const blockedTeamManual = has && isInternalTeamCommissionPayee(payee) && !fromCrm;

            if (!has || amount <= 0 || blockedTeamManual) {
                await removeCommissionExpense(existing);
                return;
            }

            const desc = payee
                ? `Commission — ${orderNo || '---'} — ${meta.label} — ${payee}`
                : `Commission — ${orderNo || '---'} — ${meta.label}`;
            const note = orderCommissionNote(tripId, orderNo, serviceKey, fromCrm);
            const rowData = [
                date || new Date().toISOString().split('T')[0],
                'COMMISSION',
                desc,
                `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
                note,
                null,
                pm,
                meta.profitLine
            ];
            const expenseObj = window.mapArrayToExpense
                ? window.mapArrayToExpense(rowData)
                : {
                    date: rowData[0],
                    category: 'COMMISSION',
                    description: desc,
                    amount,
                    note,
                    payment_method: pm,
                    profit_line: meta.profitLine
                };

            if (existing && existing.id) {
                const { data, error } = await db.from('expenses').update(expenseObj).eq('id', existing.id).select();
                if (error) throw error;
                if (data && data[0] && window.syncExpenseToLedger) window.syncExpenseToLedger(data[0], 'update');
                if (data && data[0] && window.mapExpenseToArray && Array.isArray(window.currentExpenses)) {
                    const mapped = window.mapExpenseToArray(data[0]);
                    const idx = window.currentExpenses.findIndex(row => row[5] === existing.id);
                    if (idx !== -1) window.currentExpenses[idx] = mapped;
                    else window.currentExpenses.unshift(mapped);
                }
            } else if (window.addExpense) {
                const saved = await window.addExpense(expenseObj);
                if (saved && saved[0] && window.syncExpenseToLedger) window.syncExpenseToLedger(saved[0], 'add');
                if (saved && saved[0] && window.mapExpenseToArray && Array.isArray(window.currentExpenses)) {
                    window.currentExpenses.unshift(window.mapExpenseToArray(saved[0]));
                }
            }
        }

        async function syncOrderServiceCommissions({ tripId, orderNo, date, commissions }) {
            if (!tripId) return;
            const existingMap = commissionsByService(await findOrderCommissionExpenses(tripId));
            for (const serviceKey of Object.keys(ORDER_SERVICE_COMMISSION)) {
                await upsertCommissionExpense({
                    tripId,
                    orderNo,
                    date,
                    serviceKey,
                    commission: (commissions && commissions[serviceKey]) || { has: false },
                    existing: existingMap[serviceKey] || null
                });
            }
        }

        function applyOrderServicesReview(services) {
            if (!services) return;
            const setChk = (id, on) => {
                const el = document.getElementById(id);
                if (!el) return;
                el.checked = !!on;
            };
            const setVal = (id, val) => {
                const el = document.getElementById(id);
                if (!el || val === undefined || val === null || val === '') return;
                el.value = val;
            };

            setChk('in-flag1', services.yard.on);
            const yardList = document.getElementById('yard-services-list');
            if (yardList) yardList.innerHTML = '';
            if (services.yard.on) {
                const items = Array.isArray(services.yard.items) ? services.yard.items : [];
                if (window.addYardServiceRow) {
                    if (items.length) items.forEach((it) => window.addYardServiceRow(it.desc || '', it.price || ''));
                    else window.addYardServiceRow();
                }
                if (window.calculateYardTotal) window.calculateYardTotal();
            }

            setChk('in-flag2', services.transport.on);
            if (services.transport.on) setVal('in-rate', services.transport.amount);

            if (services.rent.on) {
                setChk('in-flag3', false);
                setChk('in-move-to-rentals', true);
                setVal('in-rent-price', services.rent.amount);
                if (services.rent.period) {
                    const per = document.getElementById('in-time-rent');
                    if (per) per.value = services.rent.period;
                }
            } else {
                setChk('in-move-to-rentals', false);
                setChk('in-flag3', services.sales.on);
                if (services.sales.on) setVal('in-sales', services.sales.amount);
            }

            setChk('in-move-to-yard', services.storage.on);
            if (services.storage.on) {
                const dest = document.getElementById('in-to-yard-dest');
                if (dest) {
                    dest.value = services.storage.dest || 'RPTULIPAN';
                    dest.style.display = 'inline-block';
                }
                setVal('in-priceperday', services.storage.perDay);
                setVal('in-liftcost', services.storage.lift);
            }

            const visOpts = { clearValues: false };
            if (window.toggleYardRate) window.toggleYardRate(visOpts);
            if (window.toggleTransport) window.toggleTransport(visOpts);
            if (window.toggleSalesPrice) window.toggleSalesPrice(visOpts);
            if (window.toggleRentals) window.toggleRentals(visOpts);
            if (window.toggleToYardDestSelect) window.toggleToYardDestSelect(visOpts);
        }

        function orderReviewFieldEmpty(id) {
            const t = (document.getElementById(id)?.value || '').trim();
            return !t || t === '---';
        }

        function orderReviewHybridEmpty(selId, manId) {
            const man = document.getElementById(manId);
            const sel = document.getElementById(selId);
            const v = (man && man.style.display !== 'none') ? man.value : (sel ? sel.value : '');
            const t = (v || '').trim();
            return !t || t === '---';
        }

        function orderReviewMoneyEmpty(raw) {
            const t = (raw ?? '').toString().trim();
            if (!t) return true;
            const n = parseFloat(t);
            return isNaN(n) || n <= 0;
        }

        function showOrderServicesReviewModal(opts) {
            const modalOpts = opts || {};
            return new Promise(async (resolve) => {
                const existing = document.getElementById('order-services-review-modal');
                if (existing) existing.remove();

                const num = (id) => {
                    const raw = (document.getElementById(id)?.value || '').trim();
                    return raw;
                };
                const on = (id) => !!document.getElementById(id)?.checked;
                const yardOn = on('in-flag1');
                const transOn = on('in-flag2');
                const salesOn = on('in-flag3');
                const storageOn = on('in-move-to-yard');
                const rentOn = on('in-move-to-rentals');
                const rentPeriod = document.getElementById('in-time-rent')?.value || 'monthly';
                const storageDest = document.getElementById('in-to-yard-dest')?.value || 'RPTULIPAN';
                const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
                const existingYardItems = Array.from(document.querySelectorAll('#yard-services-list .yard-service-row')).map((r) => ({
                    desc: r.querySelector('.ys-desc')?.value || '',
                    price: r.querySelector('.ys-price')?.value || ''
                }));
                if (!existingYardItems.length && yardOn) existingYardItems.push({ desc: '', price: num('in-yardrate') });

                let priorByService = priorMapFromCommissionDraft(modalOpts.priorDraft || {});
                if (editingTripDbId && !Object.keys(priorByService).length) {
                    const expenseMap = commissionsByService(await findOrderCommissionExpenses(editingTripDbId));
                    Object.keys(expenseMap).forEach((key) => {
                        priorByService[key] = Object.assign({ choice: 'yes' }, expenseMap[key]);
                    });
                }

                const completingNow = !!modalOpts.completing;
                const crmClose = await findCrmSaleCloseForOrder(modalOpts.tripId || editingTripDbId);
                window._pendingCrmSaleClose = crmClose || null;
                const initialCrmTarget = crmCommissionTargetKey({
                    sales: salesOn && !rentOn,
                    rent: rentOn,
                    transport: transOn
                });
                if (crmClose && initialCrmTarget && priorByService[initialCrmTarget]) {
                    const priorKeep = priorByService[initialCrmTarget];
                    priorByService[initialCrmTarget] = Object.assign({}, priorKeep, {
                        amount: Number(crmClose.amount) || priorKeep.amount || 50,
                        payee: crmClose.agent_name || priorKeep.payee || '',
                        payment_method: 'cash',
                        fromCrm: true
                    });
                }

                const wrap = document.createElement('div');
                wrap.id = 'order-services-review-modal';
                wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.78);display:flex;align-items:center;justify-content:center;z-index:100000;font-family:Outfit,sans-serif;padding:16px;';

                const yardRowsHtml = (existingYardItems.length ? existingYardItems : [{ desc: '', price: '' }]).map((it, i) => `
                    <div class="osr-yard-item" style="display:flex;gap:6px;align-items:center;">
                        <input type="text" class="osr-yard-desc" list="yard-services-datalist" placeholder="Service (e.g. Paint)" value="${esc(it.desc)}" style="flex:2;padding:6px 8px;border:1px solid #fdba74;border-radius:8px;font-weight:700;font-size:0.8rem;">
                        <input type="number" class="osr-yard-price" placeholder="$0.00" value="${esc(it.price)}" step="0.01" style="width:100px;padding:6px 8px;border:1px solid #fdba74;border-radius:8px;font-weight:700;">
                        <button type="button" class="osr-yard-del" style="background:transparent;color:#ef4444;border:none;cursor:pointer;padding:4px;" title="Remove"><i class="fas fa-trash"></i></button>
                    </div>`).join('');

                const row = (opts) => `
                    <div class="osr-row" data-key="${opts.key}" style="display:flex;flex-direction:column;gap:10px;padding:12px;border:1.5px solid ${opts.color}33;border-radius:12px;background:${opts.on ? opts.bg : '#fff'};">
                        <div style="display:flex;align-items:center;gap:10px;">
                            <input type="checkbox" class="osr-chk" data-key="${opts.key}" ${opts.on ? 'checked' : ''} style="width:18px;height:18px;accent-color:${opts.color};">
                            <span style="font-family:Arial,Helvetica,sans-serif;font-weight:700;color:${opts.color};font-size:0.95rem;white-space:nowrap;letter-spacing:0.02em;">${opts.label}</span>
                            ${opts.right || ''}
                        </div>
                        <div class="osr-amounts" data-key="${opts.key}" style="display:${opts.on ? 'flex' : 'none'};gap:6px;align-items:center;flex-wrap:wrap;">
                            ${opts.extra || ''}
                        </div>
                        <div class="osr-hint" data-key="${opts.key}" style="display:none;font-size:0.72rem;font-weight:700;color:#b45309;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:6px 8px;line-height:1.35;"></div>
                    </div>`;

                wrap.innerHTML = `
                    <div role="dialog" aria-modal="true" style="background:#fff;border-radius:18px;max-width:560px;width:100%;max-height:92vh;overflow:auto;box-shadow:0 25px 50px -12px rgba(0,0,0,0.45);">
                        <div style="padding:20px 22px 8px;border-bottom:1px solid #e2e8f0;">
                            <h2 style="margin:0 0 6px;font-size:1.2rem;color:#0f172a;font-weight:800;">Review services on this order</h2>
                            <p style="margin:0;font-size:0.85rem;color:#475569;line-height:1.45;">Confirm what is checked. Missing fields are flagged below, but you can still save.</p>
                            ${crmClose && initialCrmTarget ? `<div style="margin-top:12px;padding:12px 14px;border-radius:12px;background:#1f4a3a;color:#f6efe4;font-weight:800;line-height:1.4;">CRM phone match: ${esc(crmClose.agent_name)} · $${Number(crmClose.amount) || 50}. Applies to ${esc(ORDER_SERVICE_COMMISSION[initialCrmTarget].label)}${initialCrmTarget === 'sales' ? ' (sale wins over transport)' : ''}. Confirm YES or NO below. Team commissions only come from CRM.</div>` : (crmClose ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#fff7ed;color:#9a3412;font-weight:700;font-size:0.8rem;line-height:1.4;">CRM phone match found, but this order has no Sale or Transport. Team commission will not apply (Rent / Yard / Storage are not commissionable).</div>` : `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;background:#fff7ed;color:#9a3412;font-weight:700;font-size:0.8rem;line-height:1.4;">No CRM phone match. Manual commission is for third parties only. Bianca, Isabella and Juan are paid only from a CRM close on Sale or Transport.</div>`)}
                            <div id="osr-common-hint" style="display:none;margin-top:10px;font-size:0.75rem;font-weight:700;color:#b45309;background:#fffbeb;border:1px solid #fcd34d;border-radius:8px;padding:8px 10px;"></div>
                        </div>
                        <div style="padding:16px 22px;display:flex;flex-direction:column;gap:10px;">
                            ${row({ key: 'yard', label: 'Yard Services', color: '#f97316', bg: '#fff7ed', on: yardOn, extra: `<div style="width:100%;display:flex;flex-direction:column;gap:6px;"><div id="osr-yard-list" style="display:flex;flex-direction:column;gap:6px;">${yardRowsHtml}</div><button type="button" id="osr-yard-add" style="padding:6px;background:#10b981;color:white;border:none;border-radius:6px;font-size:0.75rem;font-weight:800;cursor:pointer;"><i class="fas fa-plus"></i> Add Service</button><div id="osr-yard-total" style="font-size:0.75rem;font-weight:800;color:#9a3412;text-align:right;">Yard Total $0.00</div></div>` })}
                            ${row({ key: 'transport', label: 'Transport', color: '#1e40af', bg: '#eff6ff', on: transOn, extra: `<span style="font-size:0.7rem;font-weight:700;color:#1e3a8a;">$</span><input type="number" class="osr-amt" data-field="transport" value="${num('in-rate')}" placeholder="0.00" step="0.01" style="width:110px;padding:6px 8px;border:1px solid #93c5fd;border-radius:8px;font-weight:700;">` })}
                            ${row({ key: 'sales', label: 'Sales', color: '#059669', bg: '#ecfdf5', on: salesOn, extra: `<span style="font-size:0.7rem;font-weight:700;color:#065f46;">$</span><input type="number" class="osr-amt" data-field="sales" value="${num('in-sales')}" placeholder="0.00" step="0.01" style="width:110px;padding:6px 8px;border:1px solid #6ee7b7;border-radius:8px;font-weight:700;">` })}
                            ${row({ key: 'storage', label: 'Storage', color: '#e11d48', bg: '#fff1f2', on: storageOn, extra: `<div style="width:100%;display:flex;flex-direction:column;gap:8px;"><label style="font-size:0.72rem;font-weight:800;color:#9f1239;">Which yard?<select class="osr-amt" data-field="storageDest" style="width:100%;margin-top:4px;padding:6px 8px;border:1px solid #fda4af;border-radius:8px;font-weight:800;color:#e11d48;"><option value="RPTULIPAN"${storageDest === 'RPTULIPAN' ? ' selected' : ''}>RPTulipan Yard</option><option value="STORAGE"${storageDest === 'STORAGE' ? ' selected' : ''}>Storage Yard</option></select></label><div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;"><span style="font-size:0.65rem;font-weight:800;color:#9f1239;">/day</span><input type="number" class="osr-amt" data-field="storageDay" value="${num('in-priceperday')}" placeholder="0.00" step="0.01" style="width:88px;padding:6px 8px;border:1px solid #fda4af;border-radius:8px;font-weight:700;"><span style="font-size:0.65rem;font-weight:800;color:#9f1239;">Lift</span><input type="number" class="osr-amt" data-field="storageLift" value="${num('in-liftcost')}" placeholder="0.00" step="0.01" style="width:88px;padding:6px 8px;border:1px solid #fda4af;border-radius:8px;font-weight:700;"></div></div>` })}
                            ${row({ key: 'rent', label: 'Rent', color: '#7c3aed', bg: '#f5f3ff', on: rentOn, extra: `<span style="font-size:0.7rem;font-weight:700;color:#5b21b6;">$</span><input type="number" class="osr-amt" data-field="rent" value="${num('in-rent-price')}" placeholder="0.00" step="0.01" style="width:100px;padding:6px 8px;border:1px solid #c4b5fd;border-radius:8px;font-weight:700;"><select class="osr-amt" data-field="rentPeriod" style="padding:6px 8px;border:1px solid #c4b5fd;border-radius:8px;font-weight:700;font-size:0.75rem;"><option value="monthly"${rentPeriod === 'monthly' ? ' selected' : ''}>Monthly</option><option value="weekly"${rentPeriod === 'weekly' ? ' selected' : ''}>Weekly</option><option value="daily"${rentPeriod === 'daily' ? ' selected' : ''}>Daily</option></select>` })}

                            <div id="osr-stock-note" style="display:none;"></div>
                            <p id="osr-comm-error" style="display:none;margin:0;color:#b91c1c;font-weight:800;font-size:0.8rem;text-align:center;"></p>
                        </div>
                        <div style="padding:16px 22px 20px;display:flex;gap:10px;justify-content:flex-end;border-top:1px solid #e2e8f0;">
                            <button type="button" id="osr-cancel" style="padding:10px 16px;background:#f1f5f9;color:#334155;border:none;border-radius:8px;font-weight:800;cursor:pointer;">Back</button>
                            <button type="button" id="osr-confirm" style="padding:10px 16px;background:#059669;color:white;border:none;border-radius:8px;font-weight:800;cursor:pointer;">Confirm and save</button>
                        </div>
                    </div>`;

                document.body.appendChild(wrap);

                const errEl = wrap.querySelector('#osr-comm-error');
                const commChoice = {};
                const payeeFromDesc = (desc) => {
                    const parts = String(desc || '').split('—').map(s => s.trim()).filter(Boolean);
                    return parts.length >= 4 ? parts.slice(3).join(' — ') : '';
                };
                Object.keys(ORDER_SERVICE_COMMISSION).forEach((key) => {
                    const prior = priorByService[key];
                    commChoice[key] = prior ? (prior.choice === 'no' ? 'no' : 'yes') : '';
                });

                const paintOneComm = (key) => {
                    const box = wrap.querySelector(`.osr-comm-box[data-key="${key}"]`);
                    if (!box) return;
                    const choice = commChoice[key];
                    if (box.dataset.crmConfirm === '1') {
                        const yesBtn = box.querySelector('.osr-crm-yes');
                        const noBtn = box.querySelector('.osr-crm-no');
                        if (yesBtn) {
                            yesBtn.style.background = choice === 'yes' ? '#166534' : 'transparent';
                            yesBtn.style.borderColor = choice === 'yes' ? '#86efac' : '#86efac';
                            yesBtn.style.opacity = choice === 'no' ? '0.55' : '1';
                        }
                        if (noBtn) {
                            noBtn.style.background = choice === 'no' ? '#7f1d1d' : 'transparent';
                            noBtn.style.borderColor = '#fca5a5';
                            noBtn.style.opacity = choice === 'yes' ? '0.55' : '1';
                        }
                        return;
                    }
                    const yesBtn = box.querySelector('.osr-comm-yes');
                    const noBtn = box.querySelector('.osr-comm-no');
                    const fields = box.querySelector('.osr-comm-fields');
                    if (yesBtn) {
                        yesBtn.style.background = choice === 'yes' ? '#dc2626' : 'transparent';
                        yesBtn.style.borderColor = choice === 'yes' ? '#dc2626' : '#fca5a5';
                    }
                    if (noBtn) {
                        noBtn.style.background = choice === 'no' ? '#047857' : 'transparent';
                        noBtn.style.borderColor = choice === 'no' ? '#047857' : '#fca5a5';
                    }
                    if (fields) {
                        fields.style.display = choice === 'yes' ? 'flex' : 'none';
                        fields.style.flexDirection = 'column';
                    }
                };

                const modalCrmTargetKey = () => crmCommissionTargetKey({
                    sales: !!wrap.querySelector('.osr-chk[data-key="sales"]')?.checked,
                    rent: !!wrap.querySelector('.osr-chk[data-key="rent"]')?.checked,
                    transport: !!wrap.querySelector('.osr-chk[data-key="transport"]')?.checked
                });

                const buildCommBox = (key) => {
                    const meta = ORDER_SERVICE_COMMISSION[key];
                    const prior = priorByService[key];
                    const amt = prior ? (parseFloat(prior.amount) || '') : '';
                    const payee = prior ? (prior.payee || payeeFromDesc(prior.description)) : '';
                    const bank = prior && prior.payment_method === 'bank';
                    const crmTarget = crmClose ? modalCrmTargetKey() : null;
                    if (isInternalTeamCommissionPayee(payee) && !(crmTarget === key)) {
                        commChoice[key] = 'no';
                    }
                    if (crmClose && crmTarget === key) {
                        if (!commChoice[key]) commChoice[key] = prior && prior.choice === 'no' ? 'no' : (prior && (prior.choice === 'yes' || prior.fromCrm) ? 'yes' : '');
                        const tel = String(crmClose.phone_digits || '').replace(/\D/g, '').slice(-10);
                        const telLabel = tel.length === 10 ? `(${tel.slice(0, 3)}) ${tel.slice(3, 6)}-${tel.slice(6)}` : tel;
                        const label = meta.label.toUpperCase();
                        const box = document.createElement('div');
                        box.className = 'osr-comm-box';
                        box.dataset.key = key;
                        box.dataset.crmConfirm = '1';
                        box.style.cssText = 'padding:16px;border-radius:14px;background:#1f4a3a;border:2px solid #86efac;color:#f6efe4;';
                        box.innerHTML = `
                            <div style="font-size:1.05rem;font-weight:900;text-align:center;letter-spacing:0.02em;">CRM ${esc(label)} — $${esc(Number(crmClose.amount) || 50)}?</div>
                            <p style="margin:8px 0 14px;font-size:0.85rem;text-align:center;font-weight:700;line-height:1.4;">Phone match: <strong>${esc(telLabel || '—')}</strong><br>Closed by <strong>${esc(crmClose.agent_name)}</strong> · ${esc(crmClose.customer_name || 'customer')}. Confirm to create the ${esc(meta.label)} commission when Complete. Reject leaves the CRM stamp unused.</p>
                            <div style="display:flex;gap:10px;justify-content:center;">
                                <button type="button" class="osr-crm-yes" style="flex:1;padding:12px;border-radius:10px;border:2px solid #86efac;background:#166534;color:#f6efe4;font-weight:900;cursor:pointer;">YES — APPLY</button>
                                <button type="button" class="osr-crm-no" style="flex:1;padding:12px;border-radius:10px;border:2px solid #fca5a5;background:transparent;color:#fecaca;font-weight:900;cursor:pointer;">NO — SKIP</button>
                            </div>
                            <input type="hidden" class="osr-comm-amount" value="${esc(Number(crmClose.amount) || 50)}">
                            <input type="hidden" class="osr-comm-payee" value="${esc(crmClose.agent_name || '')}">
                            <input type="hidden" name="osr-comm-pm-${key}" value="cash">`;
                        box.querySelector('.osr-crm-yes')?.addEventListener('click', () => {
                            commChoice[key] = 'yes';
                            if (errEl) errEl.style.display = 'none';
                            paintOneComm(key);
                        });
                        box.querySelector('.osr-crm-no')?.addEventListener('click', () => {
                            commChoice[key] = 'no';
                            if (errEl) errEl.style.display = 'none';
                            paintOneComm(key);
                        });
                        return box;
                    }
                    const box = document.createElement('div');
                    box.className = 'osr-comm-box';
                    box.dataset.key = key;
                    box.style.cssText = 'padding:16px;border-radius:14px;background:#450a0a;border:2px solid #ef4444;color:#fff;';
                    box.innerHTML = `
                        <div style="font-size:1.02rem;font-weight:900;letter-spacing:0.02em;color:#fecaca;text-align:center;">DOES THIS ${meta.label.toUpperCase()} HAVE A COMMISSION?</div>
                            <p style="margin:8px 0 14px;font-size:0.8rem;color:#fecaca;text-align:center;font-weight:700;line-height:1.4;">Required. Third parties only. Team names (Bianca, Isabella, Juan) are CRM-only. This creates an expense on ${meta.profitLine === 'rpt_transportation' ? 'Transportation' : (meta.profitLine === 'rpt_yard' ? 'Yard' : 'Sales')}.</p>
                        <div style="display:flex;gap:10px;justify-content:center;">
                            <button type="button" class="osr-comm-yes" style="flex:1;padding:12px;border-radius:10px;border:2px solid #fca5a5;background:transparent;color:#fff;font-weight:900;cursor:pointer;">YES, IT DOES</button>
                            <button type="button" class="osr-comm-no" style="flex:1;padding:12px;border-radius:10px;border:2px solid #fca5a5;background:transparent;color:#fff;font-weight:900;cursor:pointer;">NO COMMISSION</button>
                        </div>
                        <div class="osr-comm-fields" style="display:none;margin-top:14px;flex-direction:column;gap:8px;">
                            <label style="font-size:0.75rem;font-weight:800;color:#fecaca;">Commission amount (not subtracted from ${meta.label})
                                <input type="number" class="osr-comm-amount" placeholder="0.00" step="0.01" value="${esc(amt)}" style="width:100%;margin-top:4px;padding:8px;border-radius:8px;border:1px solid #fca5a5;font-weight:800;color:#7f1d1d;">
                            </label>
                            <label style="font-size:0.75rem;font-weight:800;color:#fecaca;">Pay to (third party, not team)
                                <input type="text" class="osr-comm-payee" placeholder="Third-party name" value="${esc(isInternalTeamCommissionPayee(payee) ? '' : payee)}" style="width:100%;margin-top:4px;padding:8px;border-radius:8px;border:1px solid #fca5a5;font-weight:700;color:#7f1d1d;">
                            </label>
                            <div style="display:flex;gap:8px;">
                                <label style="flex:1;font-size:0.75rem;font-weight:800;color:#fecaca;display:flex;align-items:center;gap:6px;"><input type="radio" name="osr-comm-pm-${key}" value="cash" ${bank ? '' : 'checked'}> CASH</label>
                                <label style="flex:1;font-size:0.75rem;font-weight:800;color:#fecaca;display:flex;align-items:center;gap:6px;"><input type="radio" name="osr-comm-pm-${key}" value="bank" ${bank ? 'checked' : ''}> BANK</label>
                            </div>
                        </div>`;
                    box.querySelector('.osr-comm-yes')?.addEventListener('click', () => {
                        commChoice[key] = 'yes';
                        if (errEl) errEl.style.display = 'none';
                        paintOneComm(key);
                    });
                    box.querySelector('.osr-comm-no')?.addEventListener('click', () => {
                        commChoice[key] = 'no';
                        if (errEl) errEl.style.display = 'none';
                        paintOneComm(key);
                    });
                    return box;
                };

                const salesChk = () => wrap.querySelector('.osr-chk[data-key="sales"]');
                const rentChk = () => wrap.querySelector('.osr-chk[data-key="rent"]');
                const updateCommissionVisibility = () => {
                    const crmTarget = crmClose ? modalCrmTargetKey() : null;
                    Object.keys(ORDER_SERVICE_COMMISSION).forEach((key) => {
                        const serviceOn = !!wrap.querySelector(`.osr-chk[data-key="${key}"]`)?.checked;
                        const on = serviceOn;
                        const rowEl = wrap.querySelector(`.osr-row[data-key="${key}"]`);
                        let box = wrap.querySelector(`.osr-comm-box[data-key="${key}"]`);
                        const wantCrm = !!(crmClose && crmTarget === key);
                        const boxIsCrm = box && box.dataset.crmConfirm === '1';
                        if (on) {
                            if (box && boxIsCrm !== wantCrm) {
                                box.remove();
                                box = null;
                            }
                            if (!box) {
                                box = buildCommBox(key);
                                if (rowEl && rowEl.parentNode) rowEl.parentNode.insertBefore(box, rowEl.nextSibling);
                                paintOneComm(key);
                            } else {
                                box.style.display = 'block';
                            }
                        } else if (box) {
                            box.style.display = 'none';
                            if (!priorByService[key]) commChoice[key] = '';
                        }
                    });
                };
                updateCommissionVisibility();

                const addModalYardRow = (desc = '', price = '') => {
                    const list = wrap.querySelector('#osr-yard-list');
                    if (!list) return;
                    const item = document.createElement('div');
                    item.className = 'osr-yard-item';
                    item.style.cssText = 'display:flex;gap:6px;align-items:center;';
                    item.innerHTML = `
                        <input type="text" class="osr-yard-desc" list="yard-services-datalist" placeholder="Service (e.g. Paint)" value="${esc(desc)}" style="flex:2;padding:6px 8px;border:1px solid #fdba74;border-radius:8px;font-weight:700;font-size:0.8rem;">
                        <input type="number" class="osr-yard-price" placeholder="$0.00" value="${esc(price)}" step="0.01" style="width:100px;padding:6px 8px;border:1px solid #fdba74;border-radius:8px;font-weight:700;">
                        <button type="button" class="osr-yard-del" style="background:transparent;color:#ef4444;border:none;cursor:pointer;padding:4px;" title="Remove"><i class="fas fa-trash"></i></button>`;
                    list.appendChild(item);
                    updateYardModalTotal();
                };
                const updateYardModalTotal = () => {
                    const totalEl = wrap.querySelector('#osr-yard-total');
                    if (!totalEl) return;
                    let total = 0;
                    wrap.querySelectorAll('.osr-yard-price').forEach((inp) => { total += parseFloat(inp.value) || 0; });
                    totalEl.textContent = `Yard Total $${total.toFixed(2)}`;
                };
                wrap.addEventListener('input', (e) => {
                    if (e.target.classList.contains('osr-yard-price')) updateYardModalTotal();
                });
                wrap.addEventListener('click', (e) => {
                    const del = e.target.closest('.osr-yard-del');
                    if (del) {
                        const rowItem = del.closest('.osr-yard-item');
                        if (rowItem) rowItem.remove();
                        updateYardModalTotal();
                        if (typeof refreshMissingHints === 'function') refreshMissingHints();
                    }
                });
                wrap.querySelector('#osr-yard-add')?.addEventListener('click', () => { addModalYardRow(); refreshMissingHints(); });
                updateYardModalTotal();

                const confirmBtn = wrap.querySelector('#osr-confirm');
                const commonHint = wrap.querySelector('#osr-common-hint');
                const modalVal = (field) => wrap.querySelector(`.osr-amt[data-field="${field}"]`)?.value || '';
                const isChecked = (key) => !!wrap.querySelector(`.osr-chk[data-key="${key}"]`)?.checked;

                const refreshMissingHints = () => {
                    const missing = { yard: [], transport: [], sales: [], storage: [], rent: [], common: [] };
                    if (orderReviewFieldEmpty('in-date')) missing.common.push('Date');
                    if (orderReviewHybridEmpty('in-size-sel', 'in-size')) missing.common.push('Size');

                    if (isChecked('yard')) {
                        const items = Array.from(wrap.querySelectorAll('.osr-yard-item')).map((item) => ({
                            desc: (item.querySelector('.osr-yard-desc')?.value || '').trim(),
                            price: parseFloat(item.querySelector('.osr-yard-price')?.value || '0') || 0
                        })).filter((it) => it.desc || it.price > 0);
                        if (!items.length) missing.yard.push('service and price');
                        else if (items.some((it) => !it.desc)) missing.yard.push('service name');
                        else if (items.some((it) => it.price <= 0)) missing.yard.push('price');
                        if (orderReviewFieldEmpty('in-ncont')) missing.yard.push('N. Cont');
                    }
                    if (isChecked('transport')) {
                        if (orderReviewHybridEmpty('in-pickup-sel', 'in-pickup')) missing.transport.push('Pickup');
                        if (orderReviewHybridEmpty('in-delivery-sel', 'in-delivery')) missing.transport.push('Delivery');
                        if (orderReviewFieldEmpty('in-city')) missing.transport.push('City');
                        if (orderReviewFieldEmpty('in-company')) missing.transport.push('Company');
                        const statusVal = (document.getElementById('in-status-toggle')?.value || 'PENDING_PAYMENT').toUpperCase();
                        const completing = (statusVal === 'COMPLETE' || statusVal === 'PAID');
                        if (completing && orderReviewFieldEmpty('in-driver')) missing.transport.push('Driver (required to Complete)');
                        if (orderReviewMoneyEmpty(modalVal('transport'))) missing.transport.push('Trans. Price');
                        if (orderReviewFieldEmpty('in-ncont')) missing.transport.push('N. Cont');
                    }
                    if (isChecked('sales') && !isChecked('rent')) {
                        if (orderReviewMoneyEmpty(modalVal('sales'))) missing.sales.push('Sales Price');
                        if (orderReviewHybridEmpty('in-customer-sel', 'in-customer')) missing.sales.push('Customer');
                        if (orderReviewFieldEmpty('in-ncont')) missing.sales.push('N. Cont');
                    }
                    if (isChecked('storage')) {
                        if (orderReviewMoneyEmpty(modalVal('storageDay'))) missing.storage.push('Price / day');
                        if (orderReviewMoneyEmpty(modalVal('storageLift'))) missing.storage.push('Lift');
                        if (orderReviewFieldEmpty('in-ncont')) missing.storage.push('N. Cont');
                    }
                    if (isChecked('rent')) {
                        if (orderReviewMoneyEmpty(modalVal('rent'))) missing.rent.push('Rent Price');
                        if (orderReviewHybridEmpty('in-customer-sel', 'in-customer')) missing.rent.push('Customer');
                        if (orderReviewFieldEmpty('in-ncont')) missing.rent.push('N. Cont');
                    }
                    if (!isChecked('yard') && !isChecked('transport') && !isChecked('sales') && !isChecked('storage') && !isChecked('rent')) {
                        missing.common.push('no service selected');
                    }

                    let total = missing.common.length;
                    ['yard', 'transport', 'sales', 'storage', 'rent'].forEach((key) => {
                        const el = wrap.querySelector(`.osr-hint[data-key="${key}"]`);
                        const list = missing[key];
                        total += list.length;
                        if (el) {
                            if (list.length && isChecked(key)) {
                                el.style.display = 'block';
                                el.textContent = 'Missing: ' + list.join(', ');
                            } else {
                                el.style.display = 'none';
                                el.textContent = '';
                            }
                        }
                    });
                    if (commonHint) {
                        if (missing.common.length) {
                            commonHint.style.display = 'block';
                            commonHint.textContent = 'Missing: ' + missing.common.join(', ') + '. You can still save.';
                        } else {
                            commonHint.style.display = 'none';
                            commonHint.textContent = '';
                        }
                    }
                    if (confirmBtn) {
                        confirmBtn.textContent = total > 0
                            ? `Save anyway (${total} missing)`
                            : 'Confirm and save';
                    }
                    window.ReleaseStock.paintNote(wrap.querySelector('#osr-stock-note'), {
                        sales: isChecked('sales') && !isChecked('rent'),
                        storage: isChecked('storage'),
                        rent: isChecked('rent')
                    });
                };

                wrap.addEventListener('input', () => refreshMissingHints());
                wrap.addEventListener('change', () => refreshMissingHints());
                refreshMissingHints();

                wrap.querySelectorAll('.osr-chk').forEach((chk) => {
                    chk.addEventListener('change', () => {
                        const key = chk.dataset.key;
                        const amounts = wrap.querySelector(`.osr-amounts[data-key="${key}"]`);
                        const rowEl = wrap.querySelector(`.osr-row[data-key="${key}"]`);
                        if (amounts) amounts.style.display = chk.checked ? 'flex' : 'none';
                        if (rowEl) rowEl.style.background = chk.checked ? (rowEl.style.background || '') : '#fff';
                        if (key === 'yard' && chk.checked && !wrap.querySelector('.osr-yard-item')) addModalYardRow();
                        if (key === 'rent' && chk.checked && salesChk()) {
                            salesChk().checked = false;
                            salesChk().dispatchEvent(new Event('change'));
                        }
                        if (key === 'sales' && chk.checked && rentChk()) {
                            rentChk().checked = false;
                            const rentAmounts = wrap.querySelector('.osr-amounts[data-key="rent"]');
                            if (rentAmounts) rentAmounts.style.display = 'none';
                        }
                        updateCommissionVisibility();
                        refreshMissingHints();
                    });
                });

                const close = (result) => {
                    wrap.remove();
                    resolve(result);
                };

                wrap.querySelector('#osr-cancel').addEventListener('click', () => close(null));
                wrap.addEventListener('click', (e) => { if (e.target === wrap) close(null); });

                wrap.querySelector('#osr-confirm').addEventListener('click', () => {
                    const val = (field) => wrap.querySelector(`.osr-amt[data-field="${field}"]`)?.value || '';
                    const checked = (key) => !!wrap.querySelector(`.osr-chk[data-key="${key}"]`)?.checked;
                    const salesSelected = checked('sales') && !checked('rent');
                    const commissions = {};
                    const crmTarget = crmClose ? modalCrmTargetKey() : null;
                    for (const key of Object.keys(ORDER_SERVICE_COMMISSION)) {
                        if (crmClose && crmTarget === key) {
                            const box = wrap.querySelector(`.osr-comm-box[data-key="${key}"]`);
                            const choice = commChoice[key];
                            if (choice !== 'yes' && choice !== 'no') {
                                if (errEl) {
                                    errEl.textContent = `Confirm YES or NO for the CRM ${ORDER_SERVICE_COMMISSION[key].label} commission (phone match).`;
                                    errEl.style.display = 'block';
                                }
                                box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                return;
                            }
                            if (choice === 'yes') {
                                commissions[key] = {
                                    has: true,
                                    amount: box?.querySelector('.osr-comm-amount')?.value || crmClose.amount || 50,
                                    payee: box?.querySelector('.osr-comm-payee')?.value || crmClose.agent_name || '',
                                    paymentMethod: 'cash',
                                    fromCrm: true
                                };
                            } else {
                                commissions[key] = { has: false };
                                window._pendingCrmSaleClose = null;
                            }
                            continue;
                        }
                        if (!checked(key)) {
                            commissions[key] = { has: false };
                            continue;
                        }
                        const choice = commChoice[key];
                        const box = wrap.querySelector(`.osr-comm-box[data-key="${key}"]`);
                        if (choice !== 'yes' && choice !== 'no') {
                            if (errEl) {
                                errEl.textContent = `Choose YES or NO for ${ORDER_SERVICE_COMMISSION[key].label} commission.`;
                                errEl.style.display = 'block';
                            }
                            box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            return;
                        }
                        if (choice === 'yes') {
                            const amt = parseFloat(box?.querySelector('.osr-comm-amount')?.value || '0') || 0;
                            const payeeVal = (box.querySelector('.osr-comm-payee')?.value || '').trim();
                            if (amt <= 0) {
                                if (errEl) {
                                    errEl.textContent = `Enter the ${ORDER_SERVICE_COMMISSION[key].label} commission amount.`;
                                    errEl.style.display = 'block';
                                }
                                box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                return;
                            }
                            if (isInternalTeamCommissionPayee(payeeVal)) {
                                if (errEl) {
                                    errEl.textContent = 'Bianca, Isabella and Juan can only receive CRM commissions. Manual payee must be a third party.';
                                    errEl.style.display = 'block';
                                }
                                box?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                return;
                            }
                            commissions[key] = {
                                has: true,
                                amount: box.querySelector('.osr-comm-amount')?.value,
                                payee: payeeVal,
                                paymentMethod: box.querySelector(`input[name="osr-comm-pm-${key}"]:checked`)?.value || 'cash'
                            };
                        } else {
                            commissions[key] = { has: false };
                        }
                    }
                    const yardItems = Array.from(wrap.querySelectorAll('.osr-yard-item')).map((item) => ({
                        desc: item.querySelector('.osr-yard-desc')?.value || '',
                        price: item.querySelector('.osr-yard-price')?.value || ''
                    })).filter((it) => it.desc.trim() || (parseFloat(it.price) || 0) > 0);
                    close({
                        confirmed: true,
                        services: {
                            yard: { on: checked('yard'), items: yardItems },
                            transport: { on: checked('transport'), amount: val('transport') },
                            sales: { on: salesSelected, amount: val('sales') },
                            storage: { on: checked('storage'), dest: val('storageDest') || 'RPTULIPAN', perDay: val('storageDay'), lift: val('storageLift') },
                            rent: { on: checked('rent'), amount: val('rent'), period: val('rentPeriod') || 'monthly' }
                        },
                        commissions
                    });
                });
            });
        }

        let isSaving = false;
        async function addRow() {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                showAppNotice('Students cannot create or modify calendar orders.', 'error');
                return;
            }
            if (isSaving) return;

            const tripBtn = getTripArchiveButton();
            const labelSpan = tripBtn?.querySelector('.btn-archive-order-label');
            if (tripBtn) {
                tripBtn.disabled = true;
                if (labelSpan) labelSpan.textContent = 'Saving…';
                tripBtn.style.opacity = '0.7';
            }
            isSaving = true;

            try {
                const prevForFollow = (editingTripDbId && window.currentTrips)
                    ? window.currentTrips.find(t => t[0] === editingTripDbId) : null;
                const earlyFollowOn = !!(window.parseMoveMeta && prevForFollow && window.parseMoveMeta(prevForFollow[25]).parentId);
                const isNewOrderSave = !editingTripDbId && editingIndex === null;
                const wasFinalizedEarly = !!(prevForFollow && (prevForFollow[41] === 'PAID' || prevForFollow[41] === 'COMPLETE'));
                const finalizeValEarly = (document.getElementById('in-status-toggle')?.value || 'PENDING_PAYMENT').toUpperCase();
                const isFinalizedEarly = (finalizeValEarly === 'COMPLETE' || finalizeValEarly === 'PAID');
                const completingNow = isFinalizedEarly && !wasFinalizedEarly;
                const showCommissionModal = !earlyFollowOn && (isNewOrderSave || completingNow);
                if (showCommissionModal) {
                    const review = await showOrderServicesReviewModal({
                        completing: completingNow,
                        tripId: editingTripDbId,
                        priorDraft: commissionDraftFromTripNote(prevForFollow ? prevForFollow[25] : '')
                    });
                    if (!review || !review.confirmed) {
                        window._pendingCrmSaleClose = null;
                        isSaving = false;
                        restoreTripArchiveButtonUI();
                        return;
                    }
                    applyOrderServicesReview(review.services);
                    const reviewCrmTarget = crmCommissionTargetKey({
                        sales: !!(review.services && review.services.sales && review.services.sales.on),
                        rent: !!(review.services && review.services.rent && review.services.rent.on),
                        transport: !!(review.services && review.services.transport && review.services.transport.on)
                    });
                    window._pendingOrderCommissions = sanitizeOrderCommissions(
                        review.commissions || {},
                        !!window._pendingCrmSaleClose,
                        reviewCrmTarget
                    );
                } else {
                    window._pendingOrderCommissions = null;
                    window._pendingCrmSaleClose = null;
                }

                if (editingIndex === null) {
                    const ordInput = document.getElementById('in-order');
                    if (!ordInput.value || ordInput.value.trim() === '') {
                        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
                        let ordSuffix = '';
                        for (let i = 0; i < 4; i++) ordSuffix += chars.charAt(Math.floor(Math.random() * chars.length));
                        ordInput.value = 'ORD-' + ordSuffix;
                    }
                }

                const fields = [
                    'in-date', 'in-size', 'in-ncont', 'in-release', 'in-order', 'in-city', 'in-pickup',
                    'in-delivery', 'in-doors', 'in-miles', 'in-customer',
                    'in-yard', 'in-yardrate', 'in-priceperday', 'in-dateout', 'in-company', 'in-driver',
                    'in-rate', 'in-paytype', 'in-sales', 'in-collect', 'in-amount', 'in-phone',
                    'in-paiddriver', 'in-note',
                    'in-mode', 'in-rent-price', 'in-sdaterent', 'in-nextdue', 'in-qty',
                    'in-invoice-sent'
                ];

                const relSel = document.getElementById('in-release-sel');
                const relMan = document.getElementById('in-release');
                const selectedRelease = (relMan && relMan.style.display !== 'none') ? relMan.value : (relSel ? relSel.value : '');

                const custSel = document.getElementById('in-customer-sel');
                const custMan = document.getElementById('in-customer');
                const selectedCustomer = (custMan && custMan.style.display !== 'none') ? custMan.value : (custSel ? custSel.value : '');

                const pickupSel = document.getElementById('in-pickup-sel');
                const pickupMan = document.getElementById('in-pickup');
                const pickupVisible = (pickupMan && pickupMan.style.display !== 'none') ? pickupMan.value : (pickupSel ? pickupSel.value : '');
                const pickupFallback = (pickupMan?.value || pickupSel?.value || '').trim();
                const selectedPickup = (pickupVisible && pickupVisible.trim() && pickupVisible !== '---')
                    ? pickupVisible
                    : pickupFallback;

                const deliverySel = document.getElementById('in-delivery-sel');
                const deliveryMan = document.getElementById('in-delivery');
                const selectedDelivery = (deliveryMan && deliveryMan.style.display !== 'none') ? deliveryMan.value : (deliverySel ? deliverySel.value : '');

                const sizeSel = document.getElementById('in-size-sel');
                const sizeMan = document.getElementById('in-size');
                const selectedSize = (sizeMan && sizeMan.style.display !== 'none') ? sizeMan.value : (sizeSel ? sizeSel.value : '');

                const selectedRelType = document.getElementById('in-rel-type')?.value || 'DRY';
                const selectedRelCond = document.getElementById('in-rel-condition')?.value || 'USED';
                const selectedUsedGrade = window.normalizeUsedGrade
                    ? window.normalizeUsedGrade(selectedRelCond, document.getElementById('in-used-grade')?.value || '')
                    : '';

                const finalizeVal = document.getElementById('in-status-toggle')?.value || 'PENDING_PAYMENT';
                const isFinalized = (finalizeVal === 'COMPLETE' || finalizeVal === 'PAID');
                const globalStatus = isFinalized ? 'COMPLETE' : 'PENDING_PAYMENT';

                const containerSource = document.getElementById('in-container-source')?.value || 'RELEASE';
                const yardItemId = document.getElementById('in-yard-item-id')?.value;
                const isYardSource = containerSource === 'YARD' || containerSource === 'STORAGE';

                if (!isYardSource && window.isCalendarReleaseListMode && window.isCalendarReleaseListMode() && relSel && relSel.selectedIndex > 0) {
                    const d = relSel.options[relSel.selectedIndex]?.dataset || {};
                    const relCond = String(d.cond || '').trim().toUpperCase();
                    const relType = String(d.type || '').trim().toUpperCase();
                    const relSize = String(d.size || '').trim().toUpperCase();
                    const formCond = String(selectedRelCond || '').trim().toUpperCase();
                    const formType = String(selectedRelType || '').trim().toUpperCase();
                    const formSize = String(selectedSize || '').trim().toUpperCase();
                    const mismatches = [];
                    if (relCond && formCond && relCond !== formCond) mismatches.push('condition ' + relCond + ' vs ' + formCond);
                    if (relType && formType && relType !== formType) mismatches.push('type ' + relType + ' vs ' + formType);
                    if (relSize && relSize !== '---' && formSize && relSize !== formSize) mismatches.push('size ' + relSize + ' vs ' + formSize);
                    if (mismatches.length) {
                        const ok = await showAppConfirm({
                            title: 'Release does not match',
                            text: 'This release is loaded as ' + [relCond, relSize, relType].filter(Boolean).join(' / ') +
                                '. The order says ' + [formCond, formSize, formType].filter(Boolean).join(' / ') +
                                '. Save anyway?'
                        });
                        if (!ok) return;
                    }
                }

                const isMoveToYard = document.getElementById('in-move-to-yard')?.checked || false;
                const isMoveToRentals = !!document.getElementById('in-move-to-rentals')?.checked;

                // --- RELEASE STOCK RULE (see js/release-stock.js) ---
                const selectedReleaseNormalized = (selectedRelease || '').trim().toUpperCase();
                const releaseExists = (window.currentReleases || []).some(r => (r[0] || '').trim().toUpperCase() === selectedReleaseNormalized);
                const prevMoveRow = (editingTripDbId && window.currentTrips)
                    ? window.currentTrips.find(t => t[0] === editingTripDbId) : null;
                const followMeta = (window.parseMoveMeta && prevMoveRow)
                    ? window.parseMoveMeta(prevMoveRow[25]) : { parentId: null, seq: 1 };
                const isFollowOnSave = !!followMeta.parentId;

                const orderStockFacts = window.ReleaseStock.factsFromForm({
                    id: editingTripDbId,
                    release: selectedRelease,
                    size: selectedSize,
                    status: finalizeVal,
                    source: containerSource
                });
                const stockIssue = (releaseExists && !isFollowOnSave)
                    ? window.ReleaseStock.orderIssue(orderStockFacts, prevMoveRow ? window.ReleaseStock.factsFromRow(prevMoveRow) : null)
                    : null;
                if (stockIssue && stockIssue.block) {
                    showAppNotice(stockIssue.block, 'warning');
                    return;
                }
                if (stockIssue && stockIssue.confirm && !(await showAppConfirm({ title: 'N. Cont', text: stockIssue.confirm }))) return;

                const isYardDeductionCandidate = !isFollowOnSave && isYardSource && yardItemId && isFinalized;

                let wasFinalized = false;
                let wasMoveToYard = false;

                if (editingIndex !== null) {
                    const tripsSource = window.currentTrips || [];
                    const oldRow = tripsSource[editingIndex];
                    if (oldRow) {
                        wasFinalized = (oldRow[41] === 'PAID' || oldRow[41] === 'COMPLETE');
                        wasMoveToYard = !!oldRow[62]; 
                        const oldSource = oldRow[58] || 'RELEASE';
                        const oldYardId = oldRow[59];
                        const wasYardDeductionCandidate = (oldSource === 'YARD' || oldSource === 'STORAGE') && oldYardId && wasFinalized;
                        
                        if (wasYardDeductionCandidate) {
                            const { data: yardItem } = await db.from('yard_stock').select('notes, lifts').eq('id', oldYardId).single();
                            if (yardItem) {
                                let notes = yardItem.notes || '';
                                notes = notes.replace(/\[ExitDate:\s*[\d\-]+\]/g, '').trim().replace(/\s+/g, ' ');
                                const newLifts = Math.max(1, (yardItem.lifts || 2) - 1);
                                await db.from('yard_stock').update({ status: 'AVAILABLE', notes: notes, exit_date: null, lifts: newLifts, order_out: null }).eq('id', oldYardId);
                                if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(oldYardId, 'AVAILABLE', notes, null, newLifts, null);
                            } else {
                                await db.from('yard_stock').update({ status: 'AVAILABLE', exit_date: null, lifts: 1, order_out: null }).eq('id', oldYardId);
                                if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(oldYardId, 'AVAILABLE', undefined, null, 1, null);
                            }
                        }
                    }
                }

                const newQtyVal = parseInt(document.getElementById('in-qty')?.value) || 1;

                if (!isYardSource && selectedRelease && selectedRelease !== '---' && typeof window.getLastReleaseStealInfo === 'function') {
                    const preSteal = window.getLastReleaseStealInfo(
                        selectedRelease,
                        formReleaseStock(selectedRelease),
                        editingTripDbId,
                        newQtyVal
                    );
                    if (preSteal.kind === 'qty_too_high') {
                        showAppNotice(
                            'La orden más vieja solo reserva ' + (preSteal.holdQty || 1) + ' en ' + selectedRelease + '. Con QTY ' + newQtyVal + ' no se puede usar.',
                            'warning'
                        );
                        return;
                    }
                    const pendingSteal = window._pendingReleaseSteal;
                    const alreadyConfirmed = pendingSteal
                        && String(pendingSteal.relNo || '').trim().toUpperCase() === String(selectedRelease).trim().toUpperCase()
                        && pendingSteal.fromTripId;
                    if (preSteal.kind === 'steal' && !alreadyConfirmed) {
                        const orderLabel = String((preSteal.holder && preSteal.holder[5]) || preSteal.holder[0] || '').trim() || 'pending';
                        const ok = await showAppConfirm({
                            title: 'Release reservado',
                            text: 'El release ' + selectedRelease + ' está en la orden más vieja ' + orderLabel + '. Al guardar esta orden se vaciará ahí y pasará acá.'
                        });
                        if (!ok) return;
                        window._pendingReleaseSteal = {
                            relNo: selectedRelease,
                            fromTripId: preSteal.holder[0],
                            fromOrderNo: preSteal.holder[5] || ''
                        };
                    }
                }

                // Release stock: count the containers of the affected releases BEFORE saving.
                // Once the order is saved, only the difference is applied to the stock.
                const stockNotices = [];
                const stockPrevRow = editingIndex !== null ? (window.currentTrips || [])[editingIndex] : null;
                const stockBefore = await window.ReleaseStock.snapshot([stockPrevRow && stockPrevRow[4], selectedRelease]);
                const stockShortfall = window.ReleaseStock.shortfall(stockBefore, orderStockFacts);
                if (stockShortfall) throw new Error(stockShortfall);
                if (!releaseExists && window.ReleaseStock.countsAsPicked(orderStockFacts)) {
                    stockNotices.push(`Release ${selectedRelease} was not found in Releases inventory, so its stock was NOT deducted.`);
                }

                if (isYardDeductionCandidate) {
                    const orderDate = document.getElementById('in-date')?.value || new Date().toISOString().split('T')[0];
                    const { data: yardItem } = await db.from('yard_stock').select('notes, lifts').eq('id', yardItemId).single();
                    if (yardItem) {
                        let notes = yardItem.notes || '';
                        notes = notes.replace(/\[ExitDate:\s*[\d\-]+\]/g, '').trim();
                        const isStorage = notes.includes('[Storage Yard]');
                        if (isStorage) {
                            notes = notes.replace('[Storage Yard] ', '').replace('[Storage Yard]', '').trim();
                        }
                        const prefix = isStorage ? '[Storage Yard] ' : '';
                        const updatedNotes = `${prefix}[ExitDate: ${orderDate}] ${notes}`.trim().replace(/\s+/g, ' ');
                        const newLifts = (yardItem.lifts || 1) + 1;
                        const outOrderNo = document.getElementById('in-order')?.value || '---';
                        await db.from('yard_stock').update({ status: 'SOLD', notes: updatedNotes, exit_date: orderDate, lifts: newLifts, order_out: outOrderNo }).eq('id', yardItemId);
                        if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(yardItemId, 'SOLD', updatedNotes, orderDate, newLifts, outOrderNo);
                    } else {
                        const outOrderNo = document.getElementById('in-order')?.value || '---';
                        await db.from('yard_stock').update({ status: 'SOLD', exit_date: orderDate, lifts: 2, order_out: outOrderNo }).eq('id', yardItemId);
                        if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(yardItemId, 'SOLD', undefined, orderDate, 2, outOrderNo);
                    }
                }

                // --- DATA MAPPING ---
                if (window.calculateTransExtrasTotal) window.calculateTransExtrasTotal();
                const isYardPaid = document.getElementById('in-yardpaid').checked;
                const isRatePaid = document.getElementById('in-ratepaid').checked;
                const isSalesPaid = document.getElementById('in-salespaid').checked;
                const isAmountPaid = document.getElementById('in-amountpaid')?.checked;
                const isTransExtraPaid = document.getElementById('in-trans-extrapaid')?.checked;

                let stYard = isYardPaid ? 'PAID' : 'PEND';
                let stRent = document.getElementById('in-rentpaid')?.checked ? 'PAID' : 'PEND';
                let stRate = isRatePaid ? 'PAID' : 'PEND';
                let stSales = isSalesPaid ? 'PAID' : 'PEND';
                let stAmount = isAmountPaid ? 'PAID' : 'PEND';
                let stTaxVal = document.getElementById('in-taxpaid')?.checked ? 'PAID' : 'PEND';
                let stTransExtra = isTransExtraPaid ? 'PAID' : 'PEND';
                const arLockSave = (editingTripDbId && typeof window.getTripArLockInfo === 'function')
                    ? window.getTripArLockInfo(editingTripDbId) : { locked: false };
                if (arLockSave.locked && editingIndex !== null && window.currentTrips[editingIndex]) {
                    const prevPaid = window.currentTrips[editingIndex];
                    stYard = prevPaid[30] || 'PEND';
                    stRent = prevPaid[31] || 'PEND';
                    stRate = prevPaid[32] || 'PEND';
                    stSales = prevPaid[33] || 'PEND';
                    stAmount = prevPaid[34] || 'PEND';
                    stTaxVal = prevPaid[52] || 'PEND';
                    stTransExtra = prevPaid[83] || 'PEND';
                }

                const baseValues = fields.map(id => document.getElementById(id)?.value || '---');
                baseValues[1] = selectedSize || '---';
                baseValues[3] = selectedRelease || '---';
                baseValues[6] = selectedPickup || '---';
                baseValues[7] = selectedDelivery || '---';
                baseValues[10] = selectedCustomer || '---';

                let pending = 0;
                const qtyMultiplier = parseInt(document.getElementById('in-qty')?.value) || 1;
                if (stYard === 'PEND') pending += (parseFloat(document.getElementById('in-yardrate')?.value || '0') || 0) * qtyMultiplier;
                if (stRate === 'PEND') {
                    const rateCash = parseFloat(document.getElementById('in-rate-cash-amt')?.value || '0') || 0;
                    const rateBank = parseFloat(document.getElementById('in-rate-bank-amt')?.value || '0') || 0;
                    const rateTotal = (parseFloat(document.getElementById('in-rate')?.value || '0') || 0) * qtyMultiplier;
                    const cashPaid = !!document.getElementById('in-rate-cash-paid')?.checked;
                    const bankPaid = !!document.getElementById('in-rate-bank-paid')?.checked;
                    if (rateCash > 0.009 && rateBank > 0.009) {
                        if (!cashPaid) pending += rateCash;
                        if (!bankPaid) pending += rateBank;
                    } else {
                        pending += rateTotal;
                    }
                }
                if (stSales === 'PEND') pending += (parseFloat(document.getElementById('in-sales')?.value || '0') || 0) * qtyMultiplier;
                if (stTransExtra === 'PEND') pending += (parseFloat(document.getElementById('in-trans-extras-rate')?.value || '0') || 0) * qtyMultiplier;

                let existingSig, existingPhotos, existingSigDriver;
                let existingPdfUrl = '', existingPdfName = '';
                let existingPdfSigs;
                if (editingIndex !== null && window.currentTrips[editingIndex]) {
                    existingSig = window.currentTrips[editingIndex][54];
                    existingPhotos = window.currentTrips[editingIndex][55];
                    existingSigDriver = window.currentTrips[editingIndex][56];
                    existingPdfUrl = window.currentTrips[editingIndex][78] || '';
                    existingPdfName = window.currentTrips[editingIndex][79] || '';
                    existingPdfSigs = window.currentTrips[editingIndex][80];
                }

                const rowData = [
                    editingTripDbId || '', ...baseValues.slice(0, 28), baseValues[28], stYard, stRent, stRate, stSales, stAmount, pending.toFixed(2),
                    document.getElementById('in-email')?.value || '---', document.getElementById('in-truck')?.value || '---', document.getElementById('in-trailer')?.value || '---',
                    calculateFinalPay(baseValues[15], parseFloat(baseValues[23]) || 0), isYardPaid, globalStatus,
                    document.getElementById('in-flag2').checked ? 'YES' : 'NO', document.getElementById('in-flag3').checked ? 'YES' : 'NO',
                    selectedRelType, selectedRelCond,
                    document.getElementById('in-yard-cash').checked, document.getElementById('in-rate-cash').checked, document.getElementById('in-sales-cash').checked,
                    document.getElementById('in-showtax')?.checked || false, parseFloat(document.getElementById('in-taxpercent')?.value || '0') || 0,
                    document.getElementById('in-hideamounts')?.checked || false, stTaxVal,
                    newQtyVal, existingSig, existingPhotos, existingSigDriver, 'NO',
                    containerSource, yardItemId || '', '', '', isMoveToYard,
                    null, null, // indices 63-64: invoice_last_sent, invoice_reminder_count
                    (document.getElementById('in-booking')?.value || '---').toUpperCase(), // 65: booking_no
                    parseFloat(document.getElementById('in-rate-cash-amt')?.value) || 0, // 66: trans_cash_amt
                    parseFloat(document.getElementById('in-rate-bank-amt')?.value) || 0, // 67: trans_bank_amt
                    parseFloat(document.getElementById('in-yard-cash-amt')?.value) || 0, // 68: yard_cash_amt
                    parseFloat(document.getElementById('in-yard-bank-amt')?.value) || 0, // 69: yard_bank_amt
                    parseFloat(document.getElementById('in-sales-cash-amt')?.value) || 0, // 70: sales_cash_amt
                    parseFloat(document.getElementById('in-sales-bank-amt')?.value) || 0, // 71: sales_bank_amt
                    parseFloat(document.getElementById('in-amount-cash-amt')?.value) || 0, // 72: amount_cash_amt
                    parseFloat(document.getElementById('in-amount-bank-amt')?.value) || 0, // 73: amount_bank_amt
                    window.ReleaseStock.consumesRelease(orderStockFacts)                     // 74: deduct_stock (informational: this order takes containers out of the release)
                ];

                const prevCashRow = (editingTripDbId && window.currentTrips)
                    ? window.currentTrips.find(t => t[0] === editingTripDbId)
                    : (editingIndex !== null && window.currentTrips ? window.currentTrips[editingIndex] : null);
                if (window.applyDriverCashOnSave) window.applyDriverCashOnSave(rowData, prevCashRow);
                rowData[78] = existingPdfUrl;
                rowData[79] = existingPdfName;
                rowData[80] = existingPdfSigs;
                rowData[81] = document.getElementById('in-trans-extras')?.value || '[]';
                rowData[82] = parseFloat(document.getElementById('in-trans-extras-rate')?.value) || 0;
                rowData[83] = stTransExtra;
                rowData[84] = document.getElementById('in-trans-extra-pay-method')?.value === 'cash';
                const extraCashBox = document.getElementById('in-trans-extra-cash');
                if (extraCashBox) extraCashBox.checked = !!rowData[84];
                rowData[85] = prevCashRow ? (prevCashRow[85] || '') : '';
                rowData[86] = prevCashRow ? (prevCashRow[86] || '') : '';
                const formPlan = (typeof window.readStopPayPlanFromForm === 'function')
                    ? window.readStopPayPlanFromForm()
                    : (prevCashRow ? (prevCashRow[87] || '') : '');
                const stopPlan = formPlan;
                rowData[87] = stopPlan;
                let stopRes = prevCashRow ? (prevCashRow[88] || '') : '';
                const keepPaidNoPlan = !stopPlan && /^PAID_/.test(stopRes); // e.g. paid from Accounts
                if (!stopPlan && !keepPaidNoPlan) {
                    stopRes = '';
                    rowData[89] = '';
                    rowData[90] = '';
                } else {
                    if (window.isStopPayCollectPlan && window.isStopPayCollectPlan(stopPlan) && !stopRes) stopRes = 'WAITING';
                    rowData[89] = prevCashRow ? (prevCashRow[89] || '') : '';
                    rowData[90] = prevCashRow ? (prevCashRow[90] || '') : '';
                }
                rowData[91] = selectedUsedGrade;
                rowData[88] = stopRes;
                rowData[92] = prevCashRow ? (prevCashRow[92] || '') : '';
                const proofEl = document.getElementById('in-needs-proof');
                rowData[93] = proofEl ? !!proofEl.checked : (prevCashRow ? prevCashRow[93] !== false : true);
                rowData[94] = prevCashRow ? (prevCashRow[94] || '') : '';
                const auditWho = (window.userEmail || window.currentUserName || 'Unknown').toString().trim();
                const auditName = (window.currentUserName || window.userName || auditWho).toString().trim();
                // "Created by" is the ORIGINAL creator and never changes. Only a brand-new order
                // gets the current user. An existing order keeps what the database has (read it
                // fresh so a stale local copy can't overwrite it); if the creator is unknown
                // (e.g. order born from Calls before this was tracked) it stays empty instead of
                // stamping whoever edits first.
                const isExistingOrder = !!editingTripDbId || (editingIndex !== null && !!prevCashRow);
                let creatorEmail = prevCashRow && prevCashRow[60] && prevCashRow[60] !== '---' ? String(prevCashRow[60]).trim() : '';
                if (isExistingOrder && editingTripDbId && typeof db !== 'undefined' && db) {
                    try {
                        const { data: creatorRow, error: creatorErr } = await db.from('trips')
                            .select('created_by').eq('trip_id', editingTripDbId).maybeSingle();
                        if (!creatorErr && creatorRow) creatorEmail = (creatorRow.created_by || '').toString().trim();
                    } catch (creatorFetchErr) { /* keep the cached value */ }
                }
                rowData[60] = isExistingOrder ? creatorEmail : (creatorEmail || auditWho);
                const prevEmployee = prevCashRow && prevCashRow[61] && prevCashRow[61] !== '---'
                    ? String(prevCashRow[61]).trim() : '';
                rowData[61] = isExistingOrder ? (prevEmployee || rowData[60] || '---') : (rowData[60] || auditWho);
                rowData[95] = auditWho;
                let editLog = [];
                try {
                    const rawLog = prevCashRow && prevCashRow[96];
                    editLog = typeof rawLog === 'string' ? JSON.parse(rawLog || '[]') : (Array.isArray(rawLog) ? rawLog : []);
                } catch (e) { editLog = []; }
                if (!Array.isArray(editLog)) editLog = [];
                const lastEdit = editLog[editLog.length - 1];
                const stamp = { email: auditWho, name: auditName, at: new Date().toISOString() };
                if (!lastEdit || (lastEdit.email !== auditWho && lastEdit.name !== auditName)) editLog.push(stamp);
                else editLog[editLog.length - 1] = stamp;
                if (editLog.length > 25) editLog = editLog.slice(-25);
                rowData[96] = JSON.stringify(editLog);
                rowData[97] = !!document.getElementById('in-receipt-total-only')?.checked;
                const oldTripDate = prevCashRow ? String(prevCashRow[1] || '').split('T')[0] : '';
                const newTripDate = String(rowData[1] || '').split('T')[0];
                if (oldTripDate && newTripDate && oldTripDate !== newTripDate) {
                    rowData[92] = '';
                    rowData[94] = '';
                }

                const dbObj = mapArrayToTrip(rowData);
                if (oldTripDate && newTripDate && oldTripDate !== newTripDate) {
                    dbObj.route_stop = null;
                    dbObj.driver_stop_done_at = null;
                }
                dbObj.created_by = rowData[60] || null;
                dbObj.updated_by = rowData[95] || null;
                dbObj.edit_log = rowData[96] || '[]';
                if (!stopPlan && !stopRes) {
                    dbObj.stop_pay_plan = null;
                    dbObj.stop_pay_result = null;
                    dbObj.stop_pay_result_at = null;
                    dbObj.stop_pay_result_by = null;
                }
                const toYardDest = document.getElementById('in-to-yard-dest')?.value || 'RPTULIPAN';
                const yardNotesPrefix = toYardDest === 'STORAGE' ? '[Storage Yard] ' : '';
                const orderNote = (document.getElementById('in-note')?.value || '').trim();
                const combinedNotes = orderNote ? `${yardNotesPrefix}${orderNote}` : yardNotesPrefix.trim();
                
                // Save the Storage Yard marker to the trips table as well, so it persists in the calendar UI
                dbObj.note = combinedNotes || '---';
                if (isFollowOnSave && window.stampMoveNote) {
                    dbObj.note = window.stampMoveNote(dbObj.note, followMeta.parentId, followMeta.seq);
                    dbObj.has_sales = 'NO';
                    dbObj.sales_price = 0;
                    dbObj.deduct_stock = false;
                    rowData[20] = 0;
                    rowData[43] = 'NO';
                    rowData[74] = false;
                }
                if (window.stampPayNote) {
                    const splitOn = document.getElementById('in-rate-pay-method')?.value === 'split';
                    dbObj.note = window.stampPayNote(dbObj.note, splitOn ? {
                        tc: !!document.getElementById('in-rate-cash-paid')?.checked,
                        tb: !!document.getElementById('in-rate-bank-paid')?.checked
                    } : {});
                    const bothSplitPaid = splitOn
                        && document.getElementById('in-rate-cash-paid')?.checked
                        && document.getElementById('in-rate-bank-paid')?.checked;
                    if (bothSplitPaid) {
                        dbObj.st_rate = 'PAID';
                        stRate = 'PAID';
                        rowData[32] = 'PAID';
                    }
                }
                const commToStamp = sanitizeOrderCommissions(
                    (window._pendingOrderCommissions && Object.keys(window._pendingOrderCommissions).length)
                        ? window._pendingOrderCommissions
                        : commissionDraftFromTripNote(prevCashRow ? prevCashRow[25] : (prevForFollow ? prevForFollow[25] : '')),
                    !!window._pendingCrmSaleClose,
                    crmTargetFromForm()
                );
                if (window.stampCommNote && commToStamp && Object.keys(commToStamp).length) {
                    dbObj.note = window.stampCommNote(dbObj.note, commToStamp);
                }
                rowData[25] = dbObj.note;
                const yardData = {
                    container_no: (document.getElementById('in-ncont')?.value || '---').toUpperCase(),
                    size: selectedSize || '---',
                    type: selectedRelType,
                    condition: selectedRelCond,
                    origin_release: document.getElementById('in-order')?.value || '---',
                    notes: combinedNotes,
                    customer_name: selectedCustomer || '---',
                    customer_phone: document.getElementById('in-phone')?.value || '',
                    daily_rate: dbObj ? dbObj.price_per_day : (parseFloat(document.getElementById('in-priceperday')?.value) || 0),
                    liftCostStr: document.getElementById('in-liftcost')?.value
                };

                // Capture the editing state BEFORE it gets cleared
                const savedIndex = editingIndex;
                const savedTripId = editingTripDbId;

                // --- ATOMIC SYNC VIA RPC ---
                const isUUID = (str) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
                const finalTripId = savedTripId || newTripIdForDb();
                
                if (!isUUID(finalTripId)) {
                    throw new Error(`La ID de esta orden (${finalTripId}) no es compatible con el nuevo sistema UUID. Por favor, ejecuta el script de migración SQL en Supabase o contacta a soporte.`);
                }
                
                // CRITICAL FIX: Ensure dbObj has the correct trip_id so the local cache preserves it
                dbObj.trip_id = finalTripId;

                if (window.savePendingOrderPdfIfNeeded && window.pendingOrderPdfFile) {
                    try {
                        const pdfSaved = await window.savePendingOrderPdfIfNeeded(finalTripId);
                        if (pdfSaved && pdfSaved.url) {
                            dbObj.order_pdf_url = pdfSaved.url;
                            dbObj.order_pdf_name = pdfSaved.name;
                            dbObj.order_pdf_signatures = [];
                            rowData[78] = pdfSaved.url;
                            rowData[79] = pdfSaved.name;
                            rowData[80] = [];
                        }
                    } catch (pdfErr) {
                        console.error('Order PDF upload failed:', pdfErr);
                        showAppNotice('Order will save, but the PDF could not be uploaded.', 'warning');
                    }
                }

                // Billing owns invoice tracking. Calendar must never overwrite those columns
                // (receipt email is not a customer invoice).
                delete dbObj.invoice_sent;
                delete dbObj.invoice_last_sent;
                delete dbObj.invoice_reminder_count;
                delete dbObj.invoiced_services;

                console.log("Saving order via RPC sync...", { tripId: finalTripId, isMoveToYard });
                
                // BYPASS RPC YARD LOGIC to fix duplicates and phone mapping
                const { error: rpcErr } = await db.rpc('sync_order_with_yard', {
                    p_trip_id: finalTripId,
                    p_trip_data: dbObj,
                    p_order_no: document.getElementById('in-order')?.value || '---',
                    p_is_finalized: isFinalized,
                    p_move_to_yard: false, 
                    p_yard_data: yardData
                });

                if (rpcErr) throw rpcErr;

                // --- MASTER SAFETY UPDATE: Force save ALL fields from dbObj to guarantee DB matches UI ---
                const { trip_id: _ignoredId, ...masterPayload } = dbObj;
                masterPayload.move_to_yard = isMoveToYard;
                
                let { error: masterErr } = await db.from('trips').update(masterPayload).eq('trip_id', finalTripId);
                if (masterErr && /cash_collector|driver_cash_held|order_pdf_url|order_pdf_name|order_pdf_signatures|trans_extras|st_trans_extra|xe_cash|driver_started|stop_pay|used_grade|route_stop|needs_delivery_proof|driver_stop_done|updated_by|edit_log|receipt_total_only/i.test(masterErr.message || '')) {
                    console.warn('[Trips] Missing columns — run the matching SQL migration', masterErr.message);
                    delete masterPayload.cash_collector;
                    delete masterPayload.driver_cash_held;
                    delete masterPayload.order_pdf_url;
                    delete masterPayload.order_pdf_name;
                    delete masterPayload.order_pdf_signatures;
                    delete masterPayload.trans_extras;
                    delete masterPayload.trans_extras_rate;
                    delete masterPayload.st_trans_extra;
                    delete masterPayload.xe_cash;
                    delete masterPayload.driver_started_at;
                    delete masterPayload.driver_started_by;
                    delete masterPayload.stop_pay_plan;
                    delete masterPayload.stop_pay_result;
                    delete masterPayload.stop_pay_result_at;
                    delete masterPayload.stop_pay_result_by;
                    delete masterPayload.used_grade;
                    delete masterPayload.route_stop;
                    delete masterPayload.needs_delivery_proof;
                    delete masterPayload.driver_stop_done_at;
                    delete masterPayload.updated_by;
                    delete masterPayload.edit_log;
                    delete masterPayload.receipt_total_only;
                    const retry = await db.from('trips').update(masterPayload).eq('trip_id', finalTripId);
                    masterErr = retry.error;
                }
                if (masterErr) throw masterErr;

                // Last reserved container: after this order is saved, drop the release
                // from the pending order that was holding it.
                {
                    const stealRel = (selectedRelease || '').trim();
                    const pendingSteal = window._pendingReleaseSteal;
                    if (stealRel && stealRel !== '---' && !isYardSource
                        && pendingSteal
                        && String(pendingSteal.relNo || '').trim().toUpperCase() === stealRel.toUpperCase()
                        && pendingSteal.fromTripId) {
                        const holders = typeof window.getReleaseHolders === 'function'
                            ? window.getReleaseHolders(stealRel, finalTripId)
                            : [];
                        const fromId = pendingSteal.fromTripId;
                        const fromRow = holders.find(h => String(h[0]) === String(fromId))
                            || oldestReleaseHolder(holders);
                        if (fromId && String(fromId) !== String(finalTripId) && fromRow) {
                            try {
                                await updateTrip(fromId, { release_no: '---' });
                                clearTripReleaseLocal(fromId);
                                const fromOrder = (pendingSteal && pendingSteal.fromOrderNo) || fromRow[5];
                                if (fromOrder && String(fromOrder) !== '---') {
                                    stockNotices.push('Release ' + stealRel + ' se sacó de la orden ' + fromOrder + '.');
                                }
                            } catch (stealErr) {
                                console.error('[Release steal] could not clear old order', stealErr);
                                stockNotices.push('Esta orden se guardó, pero no se pudo vaciar el release en la orden anterior.');
                            }
                        }
                    }
                    clearPendingReleaseSteal();
                }

                // --- STOCK UPDATE (RELEASES) ---
                // Done right after the order is saved (before Yard / Rentals steps) so a failure
                // in those extras can never leave a finished order without its stock movement.
                // Uses the real value in the database, not the cached copy.
                stockNotices.push(...await window.ReleaseStock.apply(stockBefore));

                // Driver cash: keep the Driver Report (and any settled-week leftover) in step with what was just saved
                if (typeof window.afterTripCashSaved === 'function') {
                    try {
                        await window.afterTripCashSaved({ tripId: finalTripId, prevRow: prevCashRow, newRow: rowData });
                    } catch (cashSyncErr) {
                        console.warn('[DriverCash] sync after Calendar save failed', cashSyncErr);
                    }
                }

                const proofNeeded = !(rowData[93] === false || rowData[93] === 'false' || rowData[93] === 0 || rowData[93] === '0');
                const proofSave = await db.from('trips').update({ needs_delivery_proof: proofNeeded }).eq('trip_id', finalTripId);
                if (proofSave.error) {
                    console.warn('[Trips] needs_delivery_proof save failed', proofSave.error);
                    if (/needs_delivery_proof/i.test(proofSave.error.message || '')) {
                        showAppNotice('Order saved, but photos & signatures could not be stored.', 'warning');
                    }
                } else {
                    rowData[93] = proofNeeded;
                    dbObj.needs_delivery_proof = proofNeeded;
                }

                if (isFinalized && finalTripId && db) {
                    try {
                        await db.from('trips').update({
                            driver_started_at: null,
                            driver_started_by: null
                        }).eq('trip_id', finalTripId);
                        if (rowData) {
                            rowData[85] = '';
                            rowData[86] = '';
                        }
                    } catch (startClearErr) {
                        console.warn('Could not clear driver start after complete:', startClearErr);
                    }
                }

                // --- MANUALLY SYNC YARD STOCK ---
                if (isMoveToYard && isFinalized) {
                    try {
                        let searchOrder = yardData.origin_release;
                        let searchCont = yardData.container_no;
                        
                        // If it was already in yard, try to find it using the old values in case they were edited
                        if (wasMoveToYard && editingIndex !== null) {
                            const oldRow = window.currentTrips[editingIndex];
                            if (oldRow) {
                                searchOrder = (oldRow[5] || '').trim().toUpperCase() || searchOrder; // order_no
                                searchCont = (oldRow[3] || '').trim().toUpperCase() || searchCont; // ncont
                            }
                        }

                        const { data: existingYard } = await db.from('yard_stock')
                            .select('id, lift_cost')
                            .eq('origin_release', searchOrder)
                            .eq('container_no', searchCont)
                            .or('is_deleted.eq.false,is_deleted.is.null')
                            .limit(1);

                        const calendarDate = document.getElementById('in-date')?.value;
                        const createdAtStr = calendarDate ? new Date(calendarDate + 'T12:00:00').toISOString() : new Date().toISOString();

                        if (existingYard && existingYard.length > 0) {
                            // Update existing record
                            await db.from('yard_stock')
                                .update({ 
                                    container_no: yardData.container_no,
                                    size: yardData.size,
                                    type: yardData.type,
                                    condition: yardData.condition,
                                    origin_release: yardData.origin_release,
                                    notes: yardData.notes,
                                    customer_name: yardData.customer_name,
                                    customer_phone: yardData.customer_phone,
                                    daily_rate: yardData.daily_rate,
                                    lift_cost: yardData.liftCostStr !== '' && yardData.liftCostStr !== undefined ? parseFloat(yardData.liftCostStr) : (existingYard[0].lift_cost || 0),
                                    created_at: createdAtStr
                                })
                                .eq('id', existingYard[0].id);
                        } else {
                            // Insert new record
                            await db.from('yard_stock')
                                .insert([{ 
                                    container_no: yardData.container_no,
                                    size: yardData.size,
                                    type: yardData.type,
                                    condition: yardData.condition,
                                    origin_release: yardData.origin_release,
                                    notes: yardData.notes,
                                    customer_name: yardData.customer_name,
                                    customer_phone: yardData.customer_phone,
                                    daily_rate: yardData.daily_rate,
                                    lift_cost: yardData.liftCostStr !== '' && yardData.liftCostStr !== undefined ? parseFloat(yardData.liftCostStr) : 0,
                                    created_at: createdAtStr,
                                    status: 'AVAILABLE',
                                    entry_fee: 0,
                                    lifts: 1
                                }]);
                        }
                    } catch(err) {
                        console.error("Failed to sync yard stock manually", err);
                    }
                } else if (isMoveToYard && !isFinalized) {
                    // If they change an existing Complete order back to Pending, remove it from Yard
                    try {
                        let searchOrder = yardData.origin_release;
                        let searchCont = yardData.container_no;
                        
                        if (wasMoveToYard && editingIndex !== null) {
                            const oldRow = window.currentTrips[editingIndex];
                            if (oldRow) {
                                searchOrder = (oldRow[5] || '').trim().toUpperCase() || searchOrder;
                                searchCont = (oldRow[3] || '').trim().toUpperCase() || searchCont;
                            }
                        }

                        const yardDelQuery = searchCont && searchCont !== '---'
                            ? db.from('yard_stock').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('origin_release', searchOrder).eq('container_no', searchCont)
                            : db.from('yard_stock').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('origin_release', searchOrder);
                            
                        await yardDelQuery;
                        if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Yard Stock auto (Status -> Pending). Order: ${searchOrder}, Cont: ${searchCont}`);
                    } catch(err) {
                        console.error("Failed to remove yard stock on status change to pending", err);
                    }
                }

                // --- MANUALLY SYNC RENTALS ---
                if (isMoveToRentals && globalStatus === 'COMPLETE') {
                    try {
                        let searchOrder = yardData.origin_release;
                        let searchCont = yardData.container_no;
                        
                        const { data: existingRental } = await db.from('rentals')
                            .select('id, base_price')
                            .eq('release_no', searchOrder)
                            .eq('container_no', searchCont)
                            .or('is_deleted.eq.false,is_deleted.is.null')
                            .limit(1);

                        const calendarDate = document.getElementById('in-date')?.value || new Date().toISOString().split('T')[0];
                        
                        const sDate = new Date(calendarDate);
                        sDate.setMonth(sDate.getMonth() + 1);
                        const finalDateStr = sDate.toISOString().split('T')[0];
                        
                        // Determine base price
                        let finalBasePrice = 0;
                        if (existingRental && existingRental.length > 0) {
                            finalBasePrice = existingRental[0].base_price || 0;
                        } else {
                            const rentInput = document.getElementById('in-rent-price')?.value;
                            if (rentInput !== undefined && rentInput !== '') {
                                finalBasePrice = parseFloat(rentInput) || 0;
                            } else {
                                finalBasePrice = 150.00; // Default
                            }
                        }

                        const delSel = document.getElementById('in-delivery-sel');
                        const delMan = document.getElementById('in-delivery');
                        const delPlace = (delSel && delSel.style.display !== 'none' && delSel.value) ? delSel.value : (delMan ? delMan.value : '---');

                        const timeRentVal = document.getElementById('in-time-rent')?.value || 'monthly';
                        
                        const rentalPayload = {
                            container_no: yardData.container_no,
                            size: yardData.size,
                            release_no: yardData.origin_release,
                            customer_name: yardData.customer_name,
                            phone: yardData.customer_phone,
                            delivery_place: delPlace,
                            start_date: calendarDate,
                            final_date: finalDateStr,
                            time_rent: timeRentVal,
                            base_price: finalBasePrice,
                            daily_rate: 0,
                            status: 'ACTIVE',
                            payment_status: 'PENDING',
                            notes: yardData.notes
                        };

                        if (existingRental && existingRental.length > 0) {
                            const { data: updatedData } = await db.from('rentals').update(rentalPayload).eq('id', existingRental[0].id).select();
                            if (updatedData && updatedData.length > 0 && window.currentRentals) {
                                const idx = window.currentRentals.findIndex(r => r.id === updatedData[0].id);
                                if (idx !== -1) window.currentRentals[idx] = updatedData[0];
                            }
                        } else {
                            const { data: insertedData } = await db.from('rentals').insert([rentalPayload]).select();
                            if (insertedData && insertedData.length > 0 && window.currentRentals) {
                                window.currentRentals.unshift(insertedData[0]);
                            }
                        }

                        if (typeof window.renderRentalsTable === 'function') {
                            window.renderRentalsTable();
                        }
                    } catch(err) {
                        console.error('Error syncing with Rentals:', err);
                    }
                } else if (!isMoveToRentals && editingIndex !== null) {
                    // If they change an order and uncheck Rent, remove it from Rentals
                    try {
                        let searchOrder = yardData.origin_release;
                        let searchCont = yardData.container_no;
                        
                        const oldRow = window.currentTrips[editingIndex];
                        if (oldRow) {
                            searchOrder = (oldRow[5] || '').trim().toUpperCase() || searchOrder;
                            searchCont = (oldRow[3] || '').trim().toUpperCase() || searchCont;
                        }

                        const rentalsDelQuery = searchCont && searchCont !== '---'
                            ? db.from('rentals').delete().eq('release_no', searchOrder).eq('container_no', searchCont)
                            : db.from('rentals').delete().eq('release_no', searchOrder);
                            
                        const { data: deletedData } = await rentalsDelQuery.select('id');
                        
                        if (deletedData && deletedData.length > 0 && window.currentRentals) {
                            for (const d of deletedData) {
                                window.currentRentals = window.currentRentals.filter(r => r.id !== d.id);
                            }
                            if (typeof window.renderRentalsTable === 'function') {
                                window.renderRentalsTable();
                            }
                        }
                    } catch(err) {
                        console.error("Failed to remove rental on uncheck", err);
                    }
                }

                // --- REFRESH YARD UI ---
                if (isMoveToYard && typeof window.loadYardData === 'function') {
                    try { await window.loadYardData(true); }
                    catch (yardUiErr) { console.warn('[Yard] Could not refresh Yard view after save', yardUiErr); }
                }

                editingIndex = null; editingTripDbId = null; window.editingTripDbId = null; window.selectedTripIds = [];
                if (window.toggleDeleteSelectedBtn) window.toggleDeleteSelectedBtn();


                try {
                    const pendingCrm = window._pendingCrmSaleClose;
                    const shouldWriteCommissionExpenses = !isFollowOnSave
                        && window._pendingOrderCommissions
                        && Object.keys(window._pendingOrderCommissions).length
                        && (completingNow || (wasFinalizedEarly && isFinalizedEarly));
                    if (shouldWriteCommissionExpenses) {
                        const comms = window._pendingOrderCommissions || {};
                        const acceptedCrmKey = pendingCrm && comms.sales?.has && comms.sales?.fromCrm
                            ? 'sales'
                            : (pendingCrm && comms.transport?.has && comms.transport?.fromCrm ? 'transport' : null);
                        if (acceptedCrmKey) {
                            window._pendingOrderCommissions[acceptedCrmKey] = {
                                has: true,
                                amount: pendingCrm.amount || 50,
                                payee: pendingCrm.agent_name || '',
                                paymentMethod: 'cash',
                                fromCrm: true
                            };
                        }
                        const commsToWrite = sanitizeOrderCommissions(
                            window._pendingOrderCommissions,
                            !!acceptedCrmKey,
                            acceptedCrmKey || crmTargetFromForm()
                        );
                        window._calendarCommissionExpenseFetched = false;
                        window._calendarCommissionExpenseTripIds = null;
                        await syncOrderServiceCommissions({
                            tripId: finalTripId,
                            orderNo: document.getElementById('in-order')?.value || '---',
                            date: document.getElementById('in-date')?.value || new Date().toISOString().split('T')[0],
                            commissions: commsToWrite
                        });
                        if (acceptedCrmKey && pendingCrm?.id && !pendingCrm.applied_at && commsToWrite[acceptedCrmKey]?.has) {
                            await db.from('crm_sale_closes').update({
                                applied_at: new Date().toISOString(),
                                trip_id: String(finalTripId)
                            }).eq('id', pendingCrm.id);
                        }
                    }
                } catch (commErr) {
                    console.error('Commission expense failed:', commErr);
                    showAppNotice('Order saved, but the commission expense could not be created.', 'warning');
                }
                window._pendingOrderCommissions = null;
                window._pendingCrmSaleClose = null;

                // Check if email send was requested before form is reset
                const shouldSendEmail = document.getElementById('in-sendemail')?.checked;
                const companyOverride = document.getElementById('in-receipt-company')?.value || 'RP TULIPAN';
                // Copy rowData and set the correct trip_id (index 0)
                const emailRowData = [...rowData];
                emailRowData[0] = finalTripId;

                if (stockNotices.length) showAppNotice(stockNotices.join(' '), 'warning');
                else showAppNotice('Order saved', 'success');
                if (typeof window.upsertReleaseHoldTrip === 'function' && emailRowData) {
                    window.upsertReleaseHoldTrip(emailRowData);
                }
                if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();
                if (typeof window.warnIfRouteNeedsStops === 'function') window.warnIfRouteNeedsStops(emailRowData);
                resetForm();

                // Trigger email sending in background after database save is complete
                if (shouldSendEmail) {
                    const emailAddr = emailRowData[36];
                    if (!emailAddr || emailAddr === '---' || !emailAddr.includes('@')) {
                        console.warn("Invalid email address:", emailAddr);
                        showAppNotice('Email invalid or missing, not sent', 'warning');
                    } else {
                        console.log("Triggering receipt email send for order:", emailRowData[5]);
                        if (window.showToast) window.showToast("Generating PDF & sending email...", "info");
                        
                        // Invoke generate and send sequence asynchronously
                        window.sendReceiptEmail(emailRowData, null, companyOverride).then(() => {
                            console.log("Receipt email sent successfully for order:", emailRowData[5]);
                        }).catch(err => {
                            console.error("Failed to send receipt email from calendar:", err);
                            showAppNotice('Failed to send email', 'error');
                        });
                    }
                }

                // Our own save changed the DB version: forget the old one (the cached row is rebuilt below)
                if (window._tripVersions) window._tripVersions.delete(finalTripId);
                window._editingLoaded = null;

                if (savedIndex !== null) {
                    // OPTIMIZED UPDATE: Update the local array and the specific row UI
                    const prevRow = (window.currentTrips || []).find(t => t[0] === finalTripId)
                        || (window.allTripsUnfiltered || []).find(t => t[0] === finalTripId)
                        || (window.currentTrips || [])[savedIndex];
                    const updatedRowData = window.mapTripToArray(dbObj);
                    // Ensure the trip_id (which is at index 0) is preserved correctly
                    updatedRowData[0] = finalTripId;
                    if (prevRow) {
                        updatedRowData[57] = prevRow[57];
                        updatedRowData[63] = prevRow[63];
                        updatedRowData[64] = prevRow[64];
                        updatedRowData[75] = prevRow[75];
                    }
                    
                    if (window.currentTrips) {
                        const idxInCurrent = window.currentTrips.findIndex(t => t[0] === finalTripId);
                        if (idxInCurrent !== -1) {
                            window.currentTrips[idxInCurrent] = updatedRowData;
                        } else {
                            window.currentTrips[savedIndex] = updatedRowData;
                        }
                    }

                    if (window.allTripsUnfiltered) {
                        const unfilteredIdx = window.allTripsUnfiltered.findIndex(t => t[0] === finalTripId);
                        if (unfilteredIdx !== -1) {
                            window.allTripsUnfiltered[unfilteredIdx] = updatedRowData;
                        } else {
                            window.allTripsUnfiltered.push(updatedRowData);
                        }
                    }

                    // Find the row in the DOM and refresh it
                    const targetTr = document.querySelector(`#table-body tr[data-tripid="${finalTripId}"]`);
                    if (targetTr && typeof window.refreshSingleRowUI === 'function') {
                        window.refreshSingleRowUI(targetTr, updatedRowData);
                        console.log("UI updated locally for row:", finalTripId);
                    } else {
                        // Fallback if anything goes wrong
                        await loadTableData(null, true);
                    }
                } else {
                    // NEW ORDER: local cache update (no DB fetch!)
                    const newRowData = window.mapTripToArray(dbObj);
                    newRowData[0] = finalTripId;

                    if (!window.currentTrips) window.currentTrips = [];
                    // DUPLICATE PROTECTION: Only push if the Realtime listener hasn't already loaded it!
                    const exists = window.currentTrips.some(t => t[0] === finalTripId);
                    if (!exists) {
                        window.currentTrips.push(newRowData);
                    } else {
                        const idx = window.currentTrips.findIndex(t => t[0] === finalTripId);
                        if (idx !== -1) window.currentTrips[idx] = newRowData;
                    }

                    if (!window.allTripsUnfiltered) window.allTripsUnfiltered = [];
                    // DUPLICATE PROTECTION: Only push if the Realtime listener hasn't already loaded it!
                    const existsUnfiltered = window.allTripsUnfiltered.some(t => t[0] === finalTripId);
                    if (!existsUnfiltered) {
                        window.allTripsUnfiltered.push(newRowData);
                    } else {
                        const idx = window.allTripsUnfiltered.findIndex(t => t[0] === finalTripId);
                        if (idx !== -1) window.allTripsUnfiltered[idx] = newRowData;
                    }

                    // Re-render table locally using the updated currentTrips cache
                    await loadTableData(window.currentTrips);
                    console.log("New order added and rendered locally without DB fetch.");
                }
            } catch (err) {
                console.error("FATAL ERROR IN ADDROW:", err);
                if (err.details) console.error("Error Details:", err.details);
                if (err.hint) console.error("Error Hint:", err.hint);
                showAppNotice('Could not save: ' + (err.message || 'Database error'), 'error');
            } finally {
                isSaving = false;
                restoreTripArchiveButtonUI();
            }
        }

        function startNewOrder() {
            console.log("Starting a new order entry (clearing state)...");
            editingIndex = null;
            editingTripDbId = null;
            window.editingTripDbId = null;
            window._pendingReleaseSteal = null;
            if (typeof window.syncCalendarDriverStartUI === 'function') window.syncCalendarDriverStartUI();
            if (typeof window.syncCalendarRouteStopUI === 'function') window.syncCalendarRouteStopUI();
            if (typeof window.selectStopPayPlan === 'function') window.selectStopPayPlan('');
            if (typeof window.syncStopPayForm === 'function') window.syncStopPayForm(null);
            if (typeof window.syncNextDayConfirmBanner === 'function') window.syncNextDayConfirmBanner(null);
            window.pendingOrderPdfFile = null;
            const parentHid = document.getElementById('in-parent-trip-id');
            if (parentHid) parentHid.value = '';
            const orderEl = document.getElementById('in-order');
            if (orderEl) orderEl.readOnly = false;
            if (typeof window.renderOrderMovesPanel === 'function') window.renderOrderMovesPanel(null);

            // 1. Text, Number, and Date Inputs
            const fieldsToClear = [
                'in-ncont', 'in-release', 'in-order', 'in-delivery', 'in-miles',
                'in-yardrate', 'in-priceperday', 'in-rate', 'in-sales', 'in-amount',
                'in-phone', 'in-note', 'in-rent-price', 'in-taxpercent', 'in-paiddriver',
                'in-pickup', 'in-customer', 'in-email', 'in-qty', 'in-size',
                'in-yard', 'in-collect', 'in-mode', 'in-income', 'in-booking'
            ];

            fieldsToClear.forEach(id => {
                const el = document.getElementById(id);
                if (el) {
                    if (id === 'in-taxpercent') {
                        el.value = '7';
                    } else if (id === 'in-qty') {
                        el.value = '1';
                    } else if (id === 'in-mode') {
                        el.value = 'SALE';
                    } else if (['in-yardrate', 'in-priceperday', 'in-rate', 'in-sales', 'in-amount', 'in-miles', 'in-paiddriver', 'in-rent-price'].includes(id)) {
                        el.value = '';
                    } else {
                        el.value = '';
                    }
                }
            });

            // 2. Select Dropdowns
            const selectsToReset = [
                'in-size-sel', 'in-rel-type', 'in-rel-condition', 'in-used-grade', 'in-city', 
                'in-pickup-sel', 'in-customer-sel', 'in-doors', 'in-company', 
                'in-driver', 'in-paytype', 'in-release-sel', 'in-status-toggle',
                'in-invoice-sent', 'in-receipt-company', 'in-time-rent'
            ];
            selectsToReset.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.selectedIndex = 0;
            });
            if (window.syncUsedGradeUi) window.syncUsedGradeUi();

            // 3. Checkboxes
            const checks = [
                'in-flag1', 'in-flag2', 'in-flag3', 'in-yardpaid', 'in-rentpaid',
                'in-ratepaid', 'in-salespaid', 'in-amountpaid', 'in-yard-cash',
                'in-rate-cash', 'in-sales-cash', 'in-showtax', 'in-hideamounts', 'in-receipt-total-only', 'in-taxpaid',
                'in-sendemail', 'in-move-to-yard', 'in-move-to-rentals',
                'in-trans-extrapaid', 'in-trans-extra-cash'
            ];
            checks.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.checked = false;
            });
            if (window.syncReceiptVisUi) window.syncReceiptVisUi();

            const proofChk = document.getElementById('in-needs-proof');
            if (proofChk) proofChk.checked = true;

            if (typeof window.setContainerSource === 'function') {
                window.setContainerSource('RELEASE');
            }
            window.ReleaseStock.refreshNote();
            if (document.getElementById('in-yard-item-id')) {
                document.getElementById('in-yard-item-id').value = '';
            }
            const yardQ = document.getElementById('in-yard-stock-q');
            if (yardQ) yardQ.value = '';
            if (typeof window.applyYardSelectorFilter === 'function') window.applyYardSelectorFilter();
            if (document.getElementById('in-to-yard-dest')) {
                document.getElementById('in-to-yard-dest').value = 'RPTULIPAN';
                document.getElementById('in-to-yard-dest').style.display = 'none';
            }

            // 4. Special Dates (Reset to empty or today)
            const dates = ['in-dateout', 'in-sdaterent', 'in-nextdue'];
            dates.forEach(id => {
                const el = document.getElementById(id);
                if (el) el.value = '';
            });
            const mainDate = document.getElementById('in-date');
            if (mainDate) mainDate.value = new Date().toISOString().split('T')[0];

            // 5. Reset UI display states (Toggles)
            if (typeof toggleYardRate === 'function') toggleYardRate();
            else if (window.toggleYardRate) window.toggleYardRate();

            if (typeof toggleTransport === 'function') toggleTransport();
            else if (window.toggleTransport) window.toggleTransport();

            if (typeof toggleSalesPrice === 'function') toggleSalesPrice();
            else if (window.toggleSalesPrice) window.toggleSalesPrice();

            if (typeof toggleToYardDestSelect === 'function') toggleToYardDestSelect();
            else if (window.toggleToYardDestSelect) window.toggleToYardDestSelect();

            if (typeof toggleRentals === 'function') toggleRentals();
            else if (window.toggleRentals) window.toggleRentals();

            if (document.getElementById('rent-price-group')) {
                document.getElementById('rent-price-group').style.display = 'none';
            }

            if (typeof updateStatusColor === 'function') updateStatusColor('PEND');
            else if (window.updateStatusColor) window.updateStatusColor('PEND');

            // Hybrid mode resets
            if (typeof toggleSizeMode === 'function') toggleSizeMode('list');
            if (typeof window.resetCalendarSizeOptions === 'function') window.resetCalendarSizeOptions();
            const sizeSelReset = document.getElementById('in-size-sel');
            if (sizeSelReset) sizeSelReset.selectedIndex = 0;
            if (typeof toggleReleaseMode === 'function') toggleReleaseMode('list');
            if (window.syncReleaseMetaLock) window.syncReleaseMetaLock();
            if (typeof togglePickupAddressMode === 'function') togglePickupAddressMode('list');
            if (typeof toggleCustomerMode === 'function') toggleCustomerMode('list');

            // Clear net pay info text
            const netPayEl = document.getElementById('net-pay-info');
            if (netPayEl) netPayEl.textContent = '';

            // 6. Restore Button UI and Clear Selection
            window.selectedTripIds = []; // DESELECT any selected orders
            if (window.toggleDeleteSelectedBtn) window.toggleDeleteSelectedBtn();
            
            // Clear CSS classes from the DOM to remove highlighting
            document.querySelectorAll('#table-body tr').forEach(row => {
                row.classList.remove('editing-row', 'selected-row');
            });
            
            if (typeof restoreTripArchiveButtonUI === 'function') restoreTripArchiveButtonUI();
            if (window.selectCashCollector) window.selectCashCollector('office');
            if (window.resetSplitForms) window.resetSplitForms();
            const officeAmt = document.getElementById('in-cash-office-amt');
            const driverAmt = document.getElementById('in-cash-driver-amt');
            if (officeAmt) officeAmt.value = '';
            if (driverAmt) driverAmt.value = '';
            if (window.refreshCashCollectorUi) window.refreshCashCollectorUi();
            if (typeof window.applyCalendarArLock === 'function') window.applyCalendarArLock(null);
            if (window.renderCalendarOrderPdf) window.renderCalendarOrderPdf();
            const extraListReset = document.getElementById('trans-extras-list');
            if (extraListReset) extraListReset.innerHTML = '';
            const extraHiddenReset = document.getElementById('in-trans-extras');
            if (extraHiddenReset) extraHiddenReset.value = '[]';
            const extraRateReset = document.getElementById('in-trans-extras-rate');
            if (extraRateReset) extraRateReset.value = '';
            const extraMethodReset = document.getElementById('in-trans-extra-pay-method');
            if (extraMethodReset) extraMethodReset.value = 'bank';
            const yardListReset = document.getElementById('yard-services-list');
            if (yardListReset) yardListReset.innerHTML = '';
            if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();
        }
        window.startNewOrder = startNewOrder;
        window.resetForm = startNewOrder; // Alias for safety

        // --- OPTIMIZED UI UPDATE FOR SINGLE ROW ---
        window.refreshSingleRowUI = function(tr, rowData) {
            // Cells are rewritten from fresh data below: drop any stale company-filter snapshot.
            if (tr && tr.dataset) {
                delete tr.dataset.companyViewOn;
                delete tr.dataset.origTransportHtml;
                delete tr.dataset.origCompanyHtml;
                delete tr.dataset.origDriverHtml;
                delete tr.dataset.origPaidHtml;
            }
            const todayStr = new Date().toISOString().split('T')[0];
            const isTodayEntry = (rowData[1] === todayStr);
            
            const stYard = rowData[30];
            const stRent = rowData[31];
            const stRate = rowData[32];
            const stSales = rowData[33];
            const stAmount = rowData[34];
            const mode = rowData[26];
            const nextDueVal = rowData[29];

            // Update Datasets for Filtering & Logic
            tr.dataset.styard = stYard || 'PEND';
            tr.dataset.strent = stRent || 'PEND';
            tr.dataset.strate = stRate || 'PEND';
            tr.dataset.stsales = stSales || 'PEND';
            tr.dataset.stamount = stAmount || 'PEND';
            const famRefresh = (typeof window.getMoveFamily === 'function')
                ? window.getMoveFamily(rowData[0])
                : { moves: [rowData] };
            const famMoves = (famRefresh.moves && famRefresh.moves.length) ? famRefresh.moves : [rowData];
            const famHasPending = famMoves.some(m => {
                const st = (m[41] || '').toUpperCase();
                return st !== 'COMPLETE' && st !== 'PAID' && st !== 'DELIVERED';
            });
            const famHasComplete = famMoves.some(m => {
                const st = (m[41] || '').toUpperCase();
                return st === 'COMPLETE' || st === 'PAID' || st === 'DELIVERED';
            });
            tr.dataset.status = famHasPending ? 'PENDING_PAYMENT' : (rowData[41] || 'PENDING_PAYMENT');
            tr.dataset.statusPending = famHasPending ? 'YES' : 'NO';
            tr.dataset.statusComplete = famHasComplete ? 'YES' : 'NO';
            tr.dataset.moveDates = famMoves.map(m => (m[1] || '').toString().split('T')[0]).filter(Boolean).join('|');
            tr.dataset.seller = tripCreatorEmail(rowData);
            tr.dataset.invoiceSent = rowData[57] || 'NO';
            tr.dataset.flagYard = (rowData[12] === 'YES') ? 'YES' : 'NO';
            tr.dataset.flagTransport = (rowData[42] === 'YES') ? 'YES' : 'NO';
            tr.dataset.flagSales = (rowData[43] === 'YES') ? 'YES' : 'NO';
            tr.dataset.flagToYard = !!rowData[62] ? 'YES' : 'NO';
            tr.dataset.fromCall = (rowData[58] === 'FORM_CALL') ? 'YES' : 'NO';

            // Highlights
            tr.style.backgroundColor = '';
            tr.style.border = '';
            if (isTodayEntry) {
                const grade = window.normalizeUsedGrade
                    ? window.normalizeUsedGrade(rowData[45], rowData[91])
                    : String(rowData[91] || '').trim().toUpperCase();
                if (grade === 'CW') {
                    tr.style.backgroundColor = '#fdba74';
                    tr.style.border = '2px solid #c2410c';
                } else {
                    tr.style.backgroundColor = '#fefce8';
                    tr.style.border = '2px solid #f59e0b';
                }
            }
            if (rowData[41] === 'PENDING_PAYMENT' && rowData[1] < todayStr) {
                tr.style.backgroundColor = '#fee2e2';
                tr.style.border = '2px solid #ef4444';
            }
            if (mode === 'RENT' && nextDueVal !== '---' && new Date(nextDueVal + 'T00:00:00') < new Date()) {
                tr.style.backgroundColor = '#fff7ed';
                tr.style.border = '2px solid #f97316';
            }

            // Numerical values for filters
            tr.dataset.yardval = parseFloat(String(rowData[13]).replace(/[$,]/g, '')) || 0;
            tr.dataset.ppdval = parseFloat(String(rowData[14]).replace(/[$,]/g, '')) || 0;
            if (typeof window.stampCalendarFamilyFinance === 'function') {
                window.stampCalendarFamilyFinance(tr, famMoves);
            } else {
                tr.dataset.rateval = parseFloat(String(rowData[18]).replace(/[$,]/g, '')) || 0;
            }
            tr.dataset.salesval = parseFloat(String(rowData[20]).replace(/[$,]/g, '')) || 0;
            tr.dataset.amountval = parseFloat(String(rowData[22]).replace(/[$,]/g, '')) || 0;

            const fmtDate = (ds) => window.formatDateMMDDYYYY(ds);
            const displayData = [
                fmtDate(rowData[1]),  // 0: Date (MM/DD/YYYY)
                rowData[2],           // 1: Size
                rowData[3],           // 2: N. Cont
                (rowData[65] && rowData[65] !== '---') ? rowData[65] : '', // 3: Booking Number
                rowData[4],           // 4: Release #
                rowData[5],           // 5: Order
                rowData[6],           // 6: City
                rowData[7],           // 7: Pick Up Address
                rowData[8],           // 8: Delivery Place
                rowData[9],           // 9: Doors Direction
                rowData[10],          // 10: Miles
                rowData[11],          // 11: Customer
                (parseFloat(String(rowData[13]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 12: Yard Rate
                (parseFloat(String(rowData[18]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 13: Transport
                (parseFloat(String(rowData[20]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 14: Sales Price
                (parseFloat(String(rowData[14]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 15: Storage
                parseFloat(String(rowData[27]).replace(/[$,]/g, '')) || 0, // 16: Rent
                fmtDate(rowData[15]), // 17: Date Out (MM/DD/YYYY)
                rowData[16],          // 18: Company
                rowData[17],          // 19: Driver
                rowData[23],          // 20: Phone #
                (parseFloat(String(rowData[24]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 21: Paid Driver
                rowData[25],          // 22: Note
                tripEmployeeDisplay(rowData), // 23: Employee (creator)
                rowData[36]           // 24: Email
            ];

            const cells = tr.querySelectorAll('td');
            displayData.forEach((val, cellIdx) => {
                if (cells[cellIdx]) {
                    if ([12, 13, 14, 15, 16, 21].includes(cellIdx)) {
                        let numVal = parseFloat(String(val).replace(/[$,]/g, '')) || 0;
                        const fmtMoney = `$${numVal.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
                        cells[cellIdx].style.fontWeight = 'bold';
                        
                        if (cellIdx === 13) { // Transport
                            const isClear = (stYard === 'PAID' || numVal <= 0.01);
                            const isCash = !!rowData[46];
                            const iconClass = isCash ? 'fas fa-money-bill-wave' : 'fas fa-university';
                            const iconColor = isCash ? '#059669' : '#3b82f6';
                            cells[cellIdx].innerHTML = `<i class="${iconClass}" style="color: ${iconColor}; margin-right: 6px;"></i>${fmtMoney}`;
                            cells[cellIdx].style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                            cells[cellIdx].style.color = isClear ? '#166534' : '#991b1b';
                        } else if (cellIdx === 16) { // Rent
                            const isClear = (stRent === 'PAID' || numVal <= 0.01);
                            cells[cellIdx].textContent = fmtMoney;
                            cells[cellIdx].style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                            cells[cellIdx].style.color = isClear ? '#166534' : '#991b1b';
                        } else if (cellIdx === 12) { // Yard Rate
                            const isClear = (stYard === 'PAID' || numVal <= 0.01);
                            cells[cellIdx].textContent = fmtMoney;
                            cells[cellIdx].style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                            cells[cellIdx].style.color = isClear ? '#166534' : '#991b1b';
                        } else if (cellIdx === 15) { // Storage
                            const isClear = (stYard === 'PAID' || numVal <= 0.01);
                            cells[cellIdx].textContent = fmtMoney;
                            cells[cellIdx].style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                            cells[cellIdx].style.color = isClear ? '#166534' : '#991b1b';
                        } else if (cellIdx === 14) { // Sales
                            const isClear = (stSales === 'PAID' || numVal <= 0.01);
                            cells[cellIdx].textContent = fmtMoney;
                            cells[cellIdx].style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                            cells[cellIdx].style.color = isClear ? '#166534' : '#991b1b';
                        } else if (cellIdx === 21) { // Paid Driver
                            cells[cellIdx].textContent = fmtMoney;
                            cells[cellIdx].style.backgroundColor = '';
                            cells[cellIdx].style.color = '';
                        }
                    } else {
                        if (cellIdx < displayData.length) {
                            cells[cellIdx].style.backgroundColor = '';
                            cells[cellIdx].style.color = '';
                            if (cellIdx === 0 && typeof window.calendarDateCellHtml === 'function') {
                                cells[cellIdx].innerHTML = window.calendarDateCellHtml(val, rowData);
                            } else if (cellIdx === 5) {
                                let orderHtml = '';
                                if (typeof window.calendarArOrderCellHtml === 'function' && rowData[0]) {
                                    orderHtml = window.calendarArOrderCellHtml(val, rowData[0], rowData);
                                } else {
                                    orderHtml = val || '';
                                }
                                const payChip = (typeof window.stopPayChip === 'function') ? window.stopPayChip(rowData) : { html: '' };
                                if (payChip.html) orderHtml += ' ' + payChip.html;
                                cells[cellIdx].innerHTML = orderHtml;
                            } else if (cellIdx === 19) {
                                cells[cellIdx].innerHTML = (typeof window.calendarDriverCellHtml === 'function')
                                    ? window.calendarDriverCellHtml(rowData, famMoves, rowData[0])
                                    : (val || '');
                            } else {
                                cells[cellIdx].textContent = val;
                            }
                        }
                    }
                }
            });
        };

        window.addRow = addRow;

        function tripReservesReleaseQty(row, relNo, excludeTripId) {
            if (!row) return 0;
            if (excludeTripId && String(row[0]) === String(excludeTripId)) return 0;
            const f = window.ReleaseStock.factsFromRow(row);
            if (!f.release || f.release !== String(relNo || '').trim().toUpperCase()) return 0;
            if (window.ReleaseStock.isFinished(f) || f.status === 'DELIVERED') return 0;
            // A pending order holds its containers only if finishing it would take them out of the release.
            return window.ReleaseStock.consumesRelease(f) ? f.qty : 0;
        }

        window.getReleaseOpenSlots = function (relNo, stock, excludeTripId) {
            const pools = [];
            if (window.releaseHoldTrips && window.releaseHoldTrips.length) pools.push(window.releaseHoldTrips);
            if (window.allTripsUnfiltered && window.allTripsUnfiltered.length) pools.push(window.allTripsUnfiltered);
            if (window.currentTrips && window.currentTrips.length) pools.push(window.currentTrips);
            const seen = new Set();
            let reserved = 0;
            pools.forEach(list => {
                list.forEach(row => {
                    const id = row && row[0];
                    if (id) {
                        if (seen.has(String(id))) return;
                        seen.add(String(id));
                    }
                    reserved += tripReservesReleaseQty(row, relNo, excludeTripId);
                });
            });
            return (parseInt(stock, 10) || 0) - reserved;
        };

        function eachReleaseHoldPoolRow(fn) {
            const pools = [];
            if (window.releaseHoldTrips && window.releaseHoldTrips.length) pools.push(window.releaseHoldTrips);
            if (window.allTripsUnfiltered && window.allTripsUnfiltered.length) pools.push(window.allTripsUnfiltered);
            if (window.currentTrips && window.currentTrips.length) pools.push(window.currentTrips);
            const seen = new Set();
            pools.forEach(list => {
                list.forEach(row => {
                    const id = row && row[0];
                    if (id) {
                        if (seen.has(String(id))) return;
                        seen.add(String(id));
                    }
                    fn(row);
                });
            });
        }

        window.getReleaseHolders = function (relNo, excludeTripId) {
            const holders = [];
            eachReleaseHoldPoolRow(row => {
                const qty = tripReservesReleaseQty(row, relNo, excludeTripId);
                if (qty > 0) holders.push(row);
            });
            return holders;
        };

        function tripHoldDateMs(row) {
            const d = Date.parse(row && row[1]);
            return Number.isFinite(d) ? d : 0;
        }

        function oldestReleaseHolder(holders) {
            if (!holders || !holders.length) return null;
            return [...holders].sort((a, b) => {
                const da = tripHoldDateMs(a);
                const db = tripHoldDateMs(b);
                if (da !== db) return da - db;
                return String(a[0] || '').localeCompare(String(b[0] || ''));
            })[0];
        }

        window.getLastReleaseStealInfo = function (relNo, stock, excludeTripId, requestedQty) {
            const stockN = parseInt(stock, 10) || 0;
            const qty = parseInt(requestedQty, 10) || 1;
            const open = window.getReleaseOpenSlots(relNo, stockN, excludeTripId);
            if (open >= qty) return { kind: 'open', open, stock: stockN };
            if (stockN <= 0) return { kind: 'no_stock', open, stock: stockN };
            const holders = window.getReleaseHolders(relNo, excludeTripId);
            if (!holders.length) return { kind: 'no_stock', open, stock: stockN };
            const holder = oldestReleaseHolder(holders);
            const holdQty = parseInt(holder && holder[53], 10) || 1;
            if (qty > holdQty) {
                return { kind: 'qty_too_high', open, stock: stockN, holders, holder, qty, holdQty };
            }
            return { kind: 'steal', open, stock: stockN, holder, holders, holdQty };
        };

        function formReleaseStock(relNo) {
            const want = String(relNo || '').trim().toUpperCase();
            if (!want) return 0;
            return (window.currentReleases || []).reduce((sum, r) => {
                const no = String(Array.isArray(r) ? r[0] : (r.release_no || '')).trim().toUpperCase();
                if (no !== want) return sum;
                const stock = Array.isArray(r) ? Number(r[14]) : Number(r.total_stock);
                return sum + (parseInt(stock, 10) || 0);
            }, 0);
        }

        function formRequestedQty() {
            return parseInt(document.getElementById('in-qty')?.value, 10) || 1;
        }

        function editingTripIdForRelease() {
            return window.editingTripDbId || editingTripDbId || null;
        }

        function clearPendingReleaseSteal() {
            window._pendingReleaseSteal = null;
        }

        function clearTripReleaseLocal(tripId) {
            if (!tripId) return;
            const id = String(tripId);
            const patch = (row) => {
                if (row && String(row[0]) === id) row[4] = '---';
            };
            (window.currentTrips || []).forEach(patch);
            (window.allTripsUnfiltered || []).forEach(patch);
            (window.releaseHoldTrips || []).forEach(patch);
            if (typeof window.removeReleaseHoldTrip === 'function') window.removeReleaseHoldTrip(tripId);
        }

        window.applyPickedReleaseOption = function (relSel, thisKey, relNo) {
            if (!relSel) return;
            let picked = false;
            if (thisKey) {
                for (let i = 0; i < relSel.options.length; i++) {
                    if (relSel.options[i].dataset && relSel.options[i].dataset.key === thisKey) {
                        relSel.selectedIndex = i;
                        picked = true;
                        break;
                    }
                }
            }
            if (!picked) relSel.value = relNo;
            const relMan = document.getElementById('in-release');
            if (relMan) relMan.value = relNo;
            relSel.dispatchEvent(new Event('change', { bubbles: true }));
            if (window.syncReleasePickFace) window.syncReleasePickFace();
            if (window.syncReleaseMetaLock) window.syncReleaseMetaLock();
        };

        window.isCalendarReleaseListMode = function () {
            const man = document.getElementById('in-release');
            return !(man && man.style.display !== 'none');
        };

        window.lockReleaseMetaFromList = function (locked) {
            ['in-rel-type', 'in-rel-condition'].forEach((id) => {
                const el = document.getElementById(id);
                if (el) el.disabled = !!locked;
            });
            const gradeEl = document.getElementById('in-used-grade');
            if (gradeEl) gradeEl.disabled = false;
            const card = document.querySelector('.trip-release-card');
            if (card) card.classList.toggle('rel-meta-locked', !!locked);
        };

        window.syncReleaseMetaLock = function () {
            const sel = document.getElementById('in-release-sel');
            const opt = (sel && sel.selectedIndex > 0) ? sel.options[sel.selectedIndex] : null;
            const picked = window.isCalendarReleaseListMode() && !!(opt && opt.value);
            window.lockReleaseMetaFromList(picked);
        };

        window.clearPickedRelease = function () {
            const relSel = document.getElementById('in-release-sel');
            const relMan = document.getElementById('in-release');
            if (relSel) relSel.selectedIndex = 0;
            if (relMan) relMan.value = '';
            clearPendingReleaseSteal();
            if (window.syncReleasePickFace) window.syncReleasePickFace();
            if (window.syncReleaseMetaLock) window.syncReleaseMetaLock();
        };

        window.recheckPendingReleaseStealQty = function () {
            const steal = window._pendingReleaseSteal;
            if (!steal || !steal.relNo) return;
            const qty = formRequestedQty();
            const info = window.getLastReleaseStealInfo(
                steal.relNo,
                formReleaseStock(steal.relNo),
                editingTripIdForRelease(),
                qty
            );
            if (info.kind !== 'qty_too_high') return;
            window.clearPickedRelease();
            showAppNotice(
                'La orden más vieja solo reserva ' + (info.holdQty || 1) + ' en ' + steal.relNo + '. Con QTY ' + qty + ' no se puede usar.',
                'warning'
            );
        };

        function holdRowFromTrip(t) {
            const row = new Array(75);
            row[0] = t.trip_id || t[0];
            row[1] = t.date || t[1];
            row[3] = t.n_cont || t[3];
            row[4] = t.release_no || t[4];
            row[5] = t.order_no || t[5];
            row[25] = t.note != null ? t.note : (t[25] || '');
            row[26] = t.service_mode || t[26];
            row[41] = t.status || t[41];
            row[43] = t.has_sales || t[43];
            row[53] = t.qty != null ? t.qty : t[53];
            row[58] = t.container_source || t[58];
            row[62] = t.move_to_yard != null ? t.move_to_yard : t[62];
            return row;
        }

        window.upsertReleaseHoldTrip = function (row) {
            if (!row || !row[0]) return;
            if (!window.releaseHoldTrips) window.releaseHoldTrips = [];
            const i = window.releaseHoldTrips.findIndex(t => String(t[0]) === String(row[0]));
            if (i >= 0) window.releaseHoldTrips[i] = row;
            else window.releaseHoldTrips.push(row);
        };

        window.removeReleaseHoldTrip = function (tripId) {
            if (!tripId || !window.releaseHoldTrips || !window.releaseHoldTrips.length) return;
            const id = String(tripId);
            window.releaseHoldTrips = window.releaseHoldTrips.filter(t => String(t && t[0]) !== id);
        };

        window.loadReleaseHoldTrips = async function (force) {
            if (!force && window.releaseHoldTrips && window.releaseHoldTrips.length) return window.releaseHoldTrips;
            if (!window.getReleaseHoldTrips) return window.releaseHoldTrips || [];
            const data = await window.getReleaseHoldTrips();
            window.releaseHoldTrips = (data || []).map(holdRowFromTrip);
            return window.releaseHoldTrips;
        };

        window.syncReleasePickFace = function () {
            const sel = document.getElementById('in-release-sel');
            const lab = document.querySelector('#in-release-pick .rel-pick-label');
            if (!lab || !sel) return;
            const opt = sel.options[sel.selectedIndex];
            if (!opt || !opt.value) {
                lab.textContent = 'Select Release...';
                lab.style.color = '';
                return;
            }
            const d = opt.dataset || {};
            const bits = [opt.value];
            if (d.cond) bits.push(String(d.cond).toUpperCase());
            if (d.size && d.size !== '---') bits.push(d.size);
            lab.textContent = bits.join(' · ');
            lab.style.color = (d.openSlots === '0') ? '#991b1b' : '';
        };

        function closeReleasePicker() {
            const menu = document.getElementById('in-release-menu');
            if (menu) menu.style.display = 'none';
        }

        function bindReleasePicker() {
            const pick = document.getElementById('in-release-pick');
            const sel = document.getElementById('in-release-sel');
            if (!pick || pick.dataset.bound === 'true') return;
            pick.dataset.bound = 'true';

            let menu = document.getElementById('in-release-menu');
            if (!menu) {
                menu = document.createElement('div');
                menu.id = 'in-release-menu';
                menu.setAttribute('role', 'listbox');
                document.body.appendChild(menu);
            }

            const openMenu = async () => {
                if (window.loadReleasesData) await window.loadReleasesData();
                if (window.loadReleaseHoldTrips) await window.loadReleaseHoldTrips();
                window.updateReleaseDatalist();
                const items = menu.querySelectorAll('.rel-pick-item');
                if (!items.length && !menu.querySelector('.rel-pick-chrome')) return;
                const r = pick.getBoundingClientRect();
                const pad = 8;
                const maxAll = Math.max(120, window.innerHeight - pad * 2);
                menu.style.display = 'block';
                menu.style.height = 'auto';
                menu.style.maxHeight = 'none';
                menu.style.overflowY = 'auto';
                menu.style.minWidth = Math.max(r.width, 420) + 'px';
                menu.style.left = Math.max(pad, Math.min(r.left, window.innerWidth - 428)) + 'px';
                const natural = Math.max(menu.scrollHeight, menu.getBoundingClientRect().height);
                const h = Math.min(natural, maxAll);
                let top = r.bottom + 4;
                if (top + h > window.innerHeight - pad) {
                    top = Math.max(pad, window.innerHeight - pad - h);
                }
                menu.style.top = top + 'px';
                menu.style.maxHeight = h + 'px';
                menu.style.height = h + 'px';
            };

            pick.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (menu.style.display === 'block') closeReleasePicker();
                else openMenu();
            });
            document.addEventListener('click', (e) => {
                if (!menu.contains(e.target) && e.target !== pick && !pick.contains(e.target)) {
                    closeReleasePicker();
                }
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') closeReleasePicker();
            });
            if (sel) sel.addEventListener('change', () => window.syncReleasePickFace());
        }

        window.updateReleaseDatalist = function () {
            const relSel = document.getElementById('in-release-sel');
            const relList = document.getElementById('release-list');
            bindReleasePicker();
            if (typeof window.currentReleases === 'undefined' || !window.currentReleases) return;

            // 1. Group and Consolidate Stock to handle duplicates gracefully
            const consolidated = {};
            
            window.currentReleases.forEach(r => {
                if (!r) return;
                // Support both Array (from mapping) and Object (direct from DB)
                const relNo = (Array.isArray(r) ? r[0] : r.release_no || '').trim();
                const stock = (Array.isArray(r) ? Number(r[14]) : Number(r.total_stock) || 0);
                const size = (Array.isArray(r) ? r[16] : r.container_size || '---');
                const city = (Array.isArray(r) ? r[6] : r.city || '---');
                const type = (Array.isArray(r) ? r[2] : r.type || 'DRY');
                const cond = (Array.isArray(r) ? r[3] : r.condition || 'USED');
                const grade = window.normalizeUsedGrade
                    ? window.normalizeUsedGrade(cond, Array.isArray(r) ? r[21] : r.used_grade)
                    : '';
                const pickup = (Array.isArray(r) ? r[5] : r.depot_address || '---'); // index 5 is depot_address

                if (!relNo || relNo === '---') return;

                // Unique key for matching dropdown entry
                const key = `${relNo}|${size}|${city}|${type}|${cond}|${grade}`;
                if (!consolidated[key]) {
                    consolidated[key] = {
                        relNo, size, city, type, cond, grade, pickup,
                        totalStock: Math.max(0, stock),
                        rawData: r
                    };
                } else {
                    consolidated[key].totalStock += Math.max(0, stock);
                }
            });

            // 2. Prepare the final list
            const activeReleases = Object.values(consolidated)
                .sort((a, b) => a.relNo.localeCompare(b.relNo));

            // 3. Populate Selection UI
            // The release of the order being edited must always stay selectable, even when its
            // stock is 0 (deducted) or held by pending orders. Otherwise the saved release
            // can't be shown when the order is opened again.
            const editingIdForKeep = window.editingTripDbId || editingTripDbId || null;
            let editingRelKeep = '';
            if (editingIdForKeep) {
                const pools = [window.currentTrips, window.allTripsUnfiltered, window.releaseHoldTrips];
                for (const pool of pools) {
                    const hit = (pool || []).find(t => t && String(t[0]) === String(editingIdForKeep));
                    if (hit && hit[4] && hit[4] !== '---') { editingRelKeep = String(hit[4]).trim().toUpperCase(); break; }
                }
            }
            const itemKey = (item) => `${item.relNo}|${item.size}|${item.city}|${item.type}|${item.cond}|${item.grade || ''}`;

            if (relSel) {
                const currentVal = relSel.value;
                const currentOpt = relSel.selectedIndex > 0 ? relSel.options[relSel.selectedIndex] : null;
                const currentKey = currentOpt && currentOpt.dataset ? (currentOpt.dataset.key || '') : '';
                const editingId = editingIdForKeep;
                relSel.innerHTML = '<option value="" disabled selected>Select Release...</option>';

                const fragment = document.createDocumentFragment();
                activeReleases.forEach(item => {
                    const open = window.getReleaseOpenSlots(item.relNo, item.totalStock, editingId);
                    const relUp = String(item.relNo).trim().toUpperCase();
                    const isSelected = currentVal && String(currentVal).trim().toUpperCase() === relUp;
                    const isCurrent = isSelected || (editingRelKeep && editingRelKeep === relUp);
                    const full = open <= 0;
                    const stealable = full && item.totalStock > 0;
                    if (full && item.totalStock <= 0 && !isCurrent) return;
                    const displayText = full
                        ? `${item.relNo} · ${item.cond || 'USED'} · ${item.size} · ${item.city}  ·  reserved`
                        : `${item.relNo} · ${item.cond || 'USED'} · ${item.size} · ${item.city}  ·  ${open} remaining`;
                    const opt = document.createElement('option');
                    opt.value = item.relNo;
                    opt.dataset.key = itemKey(item);
                    opt.textContent = displayText;
                    opt.dataset.size = item.size;
                    opt.dataset.city = item.city;
                    opt.dataset.type = item.type;
                    opt.dataset.cond = item.cond;
                    opt.dataset.grade = item.grade || '';
                    opt.dataset.pickup = item.pickup;
                    opt.dataset.openSlots = String(open);
                    opt.dataset.lastReserved = stealable ? '1' : '0';
                    if (full && stealable && !isCurrent) {
                        opt.style.color = '#9a3412';
                        opt.style.backgroundColor = '#ffedd5';
                        opt.style.fontWeight = '800';
                    } else if (full && isCurrent) {
                        opt.style.color = '#b91c1c';
                        opt.style.backgroundColor = '#fee2e2';
                        opt.style.fontWeight = '800';
                    } else {
                        opt.style.color = '#15803d';
                        opt.style.backgroundColor = '#dcfce7';
                        opt.style.fontWeight = '800';
                    }
                    fragment.appendChild(opt);
                });
                relSel.appendChild(fragment);
                if (currentVal) {
                    // Several rows can share the same release # (different size/city): keep the exact one.
                    let restored = false;
                    if (currentKey) {
                        for (let i = 0; i < relSel.options.length; i++) {
                            if (relSel.options[i].dataset && relSel.options[i].dataset.key === currentKey) {
                                relSel.selectedIndex = i;
                                restored = true;
                                break;
                            }
                        }
                    }
                    if (!restored) relSel.value = currentVal;
                }
            }

            // 4. Update the fallback datalist
            if (relList) {
                relList.innerHTML = '';
                const uniqueRelNos = [...new Set(activeReleases.map(i => i.relNo))];
                const fragmentList = document.createDocumentFragment();
                uniqueRelNos.forEach(rel => {
                    const opt = document.createElement('option');
                    opt.value = rel;
                    fragmentList.appendChild(opt);
                });
                relList.appendChild(fragmentList);
            }

            const menu = document.getElementById('in-release-menu');
            window._calendarReleasePickItems = activeReleases;
            window._calendarReleasePickCtx = { itemKey, editingRelKeep, editingIdForKeep };
            if (menu) window.renderReleasePickerItems();
            window.syncReleasePickFace();
        };

        window._releasePickCondFilter = window._releasePickCondFilter || 'ALL';
        window._releasePickCityFilter = window._releasePickCityFilter || 'ALL';
        const RELEASE_PICK_HIDDEN_CITIES = new Set(['TITUSVILLE']);

        function releasePickCityLabel(city) {
            const raw = String(city || '').trim();
            if (!raw || raw === '---') return '';
            return raw;
        }

        function isReleasePickCityHidden(city) {
            const label = releasePickCityLabel(city);
            return !!(label && RELEASE_PICK_HIDDEN_CITIES.has(label.toUpperCase()));
        }

        window.renderReleasePickerItems = function () {
            const menu = document.getElementById('in-release-menu');
            const relSel = document.getElementById('in-release-sel');
            const items = window._calendarReleasePickItems || [];
            const ctx = window._calendarReleasePickCtx || {};
            if (!menu) return;
            const itemKey = ctx.itemKey || ((item) => `${item.relNo}|${item.size}|${item.city}|${item.type}|${item.cond}|${item.grade || ''}`);
            const editingRelKeep = ctx.editingRelKeep || '';
            const editingId = ctx.editingIdForKeep || null;

            let chrome = menu.querySelector('.rel-pick-chrome');
            if (!chrome) {
                chrome = document.createElement('div');
                chrome.className = 'rel-pick-chrome';
                chrome.innerHTML = '<div class="rel-pick-filters rel-pick-cond">' +
                    '<button type="button" data-rel-cond="ALL">All</button>' +
                    '<button type="button" data-rel-cond="NEW">NEW</button>' +
                    '<button type="button" data-rel-cond="USED">USED</button>' +
                    '</div><div class="rel-pick-filters rel-pick-cities"></div>' +
                    '<div class="rel-pick-list"></div>';
                chrome.addEventListener('click', (e) => {
                    const condBtn = e.target.closest('[data-rel-cond]');
                    const cityBtn = e.target.closest('[data-rel-city]');
                    if (!condBtn && !cityBtn) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (condBtn) {
                        window._releasePickCondFilter = condBtn.getAttribute('data-rel-cond') || 'ALL';
                    }
                    if (cityBtn) {
                        window._releasePickCityFilter = cityBtn.getAttribute('data-rel-city') || 'ALL';
                    }
                    window.renderReleasePickerItems();
                });
                menu.innerHTML = '';
                menu.appendChild(chrome);
            }

            const filter = String(window._releasePickCondFilter || 'ALL').toUpperCase();
            chrome.querySelectorAll('[data-rel-cond]').forEach((btn) => {
                btn.classList.toggle('active', String(btn.getAttribute('data-rel-cond') || '').toUpperCase() === filter);
            });

            const cityFilter = String(window._releasePickCityFilter || 'ALL').trim().toUpperCase();
            const cities = [...new Set(items.map((item) => releasePickCityLabel(item.city)).filter(Boolean))]
                .filter((city) => !isReleasePickCityHidden(city))
                .sort((a, b) => a.localeCompare(b));
            if (cityFilter !== 'ALL' && !cities.some((c) => c.toUpperCase() === cityFilter)) {
                window._releasePickCityFilter = 'ALL';
            }
            const cityFilterNow = String(window._releasePickCityFilter || 'ALL').trim().toUpperCase();
            let cityRow = chrome.querySelector('.rel-pick-cities');
            if (!cityRow) {
                cityRow = document.createElement('div');
                cityRow.className = 'rel-pick-filters rel-pick-cities';
                const condRow = chrome.querySelector('.rel-pick-cond') || chrome.querySelector('.rel-pick-filters');
                if (condRow && condRow.nextSibling) chrome.insertBefore(cityRow, condRow.nextSibling);
                else chrome.insertBefore(cityRow, chrome.firstChild);
            }
            cityRow.innerHTML = '<button type="button" data-rel-city="ALL">All cities</button>' +
                cities.map((city) => {
                    const safe = String(city).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
                    return '<button type="button" data-rel-city="' + safe + '">' + safe + '</button>';
                }).join('');
            cityRow.querySelectorAll('[data-rel-city]').forEach((btn) => {
                btn.classList.toggle('active', String(btn.getAttribute('data-rel-city') || '').trim().toUpperCase() === cityFilterNow);
            });

            const list = chrome.querySelector('.rel-pick-list');
            if (!list) return;
            const currentVal = relSel ? relSel.value : '';
            const selOptNow = (relSel && relSel.selectedIndex > 0) ? relSel.options[relSel.selectedIndex] : null;
            const selKeyNow = selOptNow && selOptNow.dataset ? (selOptNow.dataset.key || '') : '';
            list.innerHTML = '';
            const frag = document.createDocumentFragment();
            items.forEach((item) => {
                const condUp = String(item.cond || 'USED').toUpperCase();
                if (filter !== 'ALL' && condUp !== filter) return;
                const cityLabel = releasePickCityLabel(item.city);
                if (isReleasePickCityHidden(cityLabel)) return;
                if (cityFilterNow !== 'ALL' && cityLabel.toUpperCase() !== cityFilterNow) return;
                const open = window.getReleaseOpenSlots(item.relNo, item.totalStock, editingId);
                const relUp = String(item.relNo).trim().toUpperCase();
                const thisKey = itemKey(item);
                const isSelected = currentVal && String(currentVal).trim().toUpperCase() === relUp;
                const isCurrent = isSelected || (editingRelKeep && editingRelKeep === relUp);
                const full = open <= 0;
                const stealable = full && item.totalStock > 0;
                if (full && item.totalStock <= 0 && !isCurrent) return;
                const row = document.createElement('div');
                row.className = 'rel-pick-item ' + (full && !isCurrent
                    ? (stealable ? 'stealable' : 'full')
                    : 'ok');
                if (isSelected && (!selKeyNow || selKeyNow === thisKey)) row.classList.add('active');
                const subParts = [item.size, item.city, item.type];
                if (condUp === 'USED' && item.grade) subParts.push(item.grade);
                if (item.pickup && item.pickup !== '---') subParts.push(item.pickup);
                const stockTxt = full ? 'reserved' : (open + ' remaining');
                row.innerHTML = '<div class="rel-pick-top">' +
                    '<span class="rel-pick-no">' + String(item.relNo).replace(/</g, '&lt;') + '</span>' +
                    '<span class="rel-pick-badge ' + (condUp === 'NEW' ? 'new' : 'used') + '">' + condUp + '</span>' +
                    '<span>' + stockTxt + '</span></div>' +
                    '<div class="rel-pick-sub">' + subParts.filter(Boolean).join(' · ').replace(/</g, '&lt;') + '</div>';
                row.dataset.value = item.relNo;
                if (full && !isCurrent && !stealable) {
                    row.title = 'Pending orders already hold this release. Stock in Releases is not zero.';
                } else {
                    row.addEventListener('click', async () => {
                        if (!relSel) return;
                        if (typeof window.toggleReleaseMode === 'function') window.toggleReleaseMode('list');
                        const qty = formRequestedQty();
                        const editingNow = editingTripIdForRelease();
                        if (stealable && !isCurrent) {
                            const info = window.getLastReleaseStealInfo(item.relNo, item.totalStock, editingNow, qty);
                            closeReleasePicker();
                            if (info.kind === 'qty_too_high') {
                                showAppNotice(
                                    'La orden más vieja solo reserva ' + (info.holdQty || 1) + ' en ' + item.relNo + '. Con QTY ' + qty + ' no se puede usar.',
                                    'warning'
                                );
                                return;
                            }
                            if (info.kind !== 'steal') {
                                showAppNotice('Ese release no se puede tomar ahora.', 'warning');
                                return;
                            }
                            const orderLabel = String(info.holder[5] || info.holder[0] || '').trim() || 'pending';
                            const ok = await showAppConfirm({
                                title: 'Release reservado',
                                text: 'El release ' + item.relNo + ' está en la orden más vieja ' + orderLabel + '. Al guardar esta orden se vaciará ahí y pasará acá.'
                            });
                            if (!ok) return;
                            window._pendingReleaseSteal = {
                                relNo: item.relNo,
                                fromTripId: info.holder[0],
                                fromOrderNo: info.holder[5] || ''
                            };
                        } else {
                            const keepSteal = window._pendingReleaseSteal
                                && String(window._pendingReleaseSteal.relNo || '').trim().toUpperCase() === relUp;
                            if (!keepSteal) clearPendingReleaseSteal();
                        }
                        window.applyPickedReleaseOption(relSel, thisKey, item.relNo);
                        closeReleasePicker();
                    });
                }
                frag.appendChild(row);
            });
            list.appendChild(frag);
        };

        // --- DYNAMIC SIZE FILTER BASED ON RELEASE STOCK ---
        const setupReleaseValidation = () => {
            const relSel = document.getElementById('in-release-sel');
            const relMan = document.getElementById('in-release');
            const inSizeSelect = document.getElementById('in-size-sel');
            const relType = document.getElementById('in-rel-type');
            const relCond = document.getElementById('in-rel-condition');

            const inQtyEl = document.getElementById('in-qty');
            if (inQtyEl && inQtyEl.dataset.releaseStealBound !== 'true') {
                inQtyEl.dataset.releaseStealBound = 'true';
                inQtyEl.addEventListener('input', () => {
                    if (typeof window.recheckPendingReleaseStealQty === 'function') window.recheckPendingReleaseStealQty();
                });
                inQtyEl.addEventListener('change', () => {
                    if (typeof window.recheckPendingReleaseStealQty === 'function') window.recheckPendingReleaseStealQty();
                });
            }

            // PERF FIX: Guard against duplicate listener registration.
            // setupReleaseValidation() is called both at init AND inside loadTableData().
            // Without this guard, every table reload stacks new event listeners on these inputs,
            // causing 5x, 10x, etc. validation callbacks on each change.
            if (relSel && relSel.dataset.validationBound === 'true') return;
            if (relSel) relSel.dataset.validationBound = 'true';

            const validateStockUI = () => {
                const selectedRel = (relMan && relMan.style.display !== 'none') ? relMan.value : (relSel ? relSel.value : '');
                const selectedSize = inSizeSelect ? inSizeSelect.value : '';
                const selectedRelType = relType?.value;
                const selectedRelCond = relCond?.value;
                const tripBtn = getTripArchiveButton();
                const labelSpan = tripBtn?.querySelector('.btn-archive-order-label');

                if (!tripBtn || (labelSpan && labelSpan.textContent === 'Saving…')) return;

                if (!selectedRel || selectedRel === '---' || !selectedSize || !selectedRelType || !selectedRelCond) {
                    restoreTripArchiveButtonUI();
                    return;
                }
                if (currentReleases.length === 0) {
                    restoreTripArchiveButtonUI();
                    return;
                }

                // Filter rows by Release No, Type, and Condition
                const matchingRows = currentReleases.filter(r => r[0] === selectedRel && r[2] === selectedRelType && r[3] === selectedRelCond);
                if (matchingRows.length === 0) {
                    restoreTripArchiveButtonUI();
                    tripBtn.title = 'Entrada de Release externa (no registrada en Form Releases).';
                    return;
                }

                // Match exact specific size (Index 16)
                const exactSizeRows = matchingRows.filter(r => (r[16] || '').trim() === selectedSize.trim());

                let idx = -1;
                if (selectedSize.startsWith("20")) { idx = 7; sizeBase = "20'"; }
                else if (selectedSize.startsWith("40")) { idx = 9; sizeBase = "40'"; }
                else if (selectedSize.startsWith("45")) { idx = 11; sizeBase = "45'"; }

                if (exactSizeRows.length > 0) {
                    totalStock = exactSizeRows.reduce((sum, r) => sum + (parseInt(r[idx]) || 0), 0);
                } else if (idx !== -1) {
                    // Fallback to generic matching if no specific size records exist yet
                    totalStock = matchingRows.reduce((sum, r) => sum + (parseInt(r[idx]) || 0), 0);
                }

                if (editingIndex !== null) {
                    const oldTripData = currentTrips[editingIndex];
                    // Clean function to ignore emojis/extra info in parentheses
                    const cleanVal = (v) => (v || '').toString().split('(')[0].trim().toUpperCase();

                    const sameRel  = cleanVal(oldTripData[4])  === cleanVal(selectedRel);
                    const sameSize = cleanVal(oldTripData[2])  === cleanVal(selectedSize);
                    const sameType = cleanVal(oldTripData[44]) === cleanVal(selectedRelType);
                    const sameCond = cleanVal(oldTripData[45]) === cleanVal(selectedRelCond);

                    if (oldTripData && sameRel && sameSize && sameType && sameCond) {
                        bypass = true;
                    }
                }

                const requestedQty = parseInt(document.getElementById('in-qty')?.value) || 1;
                if (totalStock < requestedQty && !bypass) {
                    tripBtn.disabled = true;
                    tripBtn.style.opacity = '0.5';
                    if (labelSpan) labelSpan.textContent = 'No stock';
                    tripBtn.title = `Sin stock para ${sizeBase || 'esta medida'}.`;
                    if (editingIndex !== null) tripBtn.classList.add('btn-update');
                } else {
                    tripBtn.disabled = false;
                    tripBtn.style.opacity = '1';
                    tripBtn.title = editingIndex !== null ? 'Save changes to this trip' : 'Save trip to database';
                    restoreTripArchiveButtonUI();
                }
            };

            window.refreshTripArchiveStockUi = validateStockUI;

            const autoPopulateFromRelease = () => {
                const relSel = document.getElementById('in-release-sel');
                const relMan = document.getElementById('in-release');
                const manVisible = relMan && relMan.style.display !== 'none';
                const selVal = (relSel && relSel.value) ? String(relSel.value).trim() : '';
                const manVal = (relMan && relMan.value) ? String(relMan.value).trim() : '';
                // Native select stays visually hidden behind the picker; prefer its value
                // unless the user is typing in manual mode.
                const selectedRel = manVisible ? (manVal || selVal) : (selVal || manVal);
                
                if (!selectedRel || selectedRel === '---') return;

                let rowData = null;

                // 1. Try to get data from the selected OPTION (most reliable and fast)
                if (relSel && selVal && relSel.selectedIndex > 0) {
                    const opt = relSel.options[relSel.selectedIndex];
                    if (opt && opt.dataset && (opt.dataset.size || opt.dataset.city || opt.dataset.pickup)) {
                        rowData = {
                            city: opt.dataset.city,
                            size: opt.dataset.size,
                            pickup: opt.dataset.pickup,
                            type: opt.dataset.type,
                            cond: opt.dataset.cond,
                            grade: opt.dataset.grade || ''
                        };
                    }
                }

                // 2. Fallback to searching the array (Manual mode or if attributes failed)
                if (!rowData && typeof currentReleases !== 'undefined') {
                    const currentSize = document.getElementById('in-size')?.value
                        || document.getElementById('in-size-sel')?.value
                        || '';
                    const want = selectedRel.toUpperCase();
                    const match = currentReleases.find(r => String(r[0] || '').trim().toUpperCase() === want && String(r[16] || '') === currentSize)
                               || currentReleases.find(r => String(r[0] || '').trim().toUpperCase() === want);
                    if (match) {
                        rowData = {
                            city: match[6],
                            size: match[16],
                            pickup: match[5], // Use index 5 (depot_address) instead of index 4 (depot name)
                            type: match[2],
                            cond: match[3],
                            grade: match[21] || ''
                        };
                    }
                }

                if (rowData) {
                    // Update form elements
                    const inCity = document.getElementById('in-city');
                    if (inCity) inCity.value = rowData.city || '';

                    const inSize = document.getElementById('in-size');
                    const inSizeSel = document.getElementById('in-size-sel');
                    if (rowData.size && rowData.size !== '---') {
                        // 1. Update Manual Input
                        if (inSize) inSize.value = rowData.size;
                        
                        // 2. Try to update Select Dropdown
                        if (inSizeSel) {
                            let sizeExistsInSel = false;
                            for (let opt of inSizeSel.options) {
                                if (opt.value === rowData.size) {
                                    inSizeSel.value = rowData.size;
                                    sizeExistsInSel = true;
                                    break;
                                }
                            }
                            // 3. If size not in list, switch to manual mode to ensure it's visible/used
                            if (!sizeExistsInSel && window.toggleSizeMode) {
                                window.toggleSizeMode('manual');
                            } else if (sizeExistsInSel && window.toggleSizeMode) {
                                window.toggleSizeMode('list');
                            }
                        }
                    }

                    const inPickup = document.getElementById('in-pickup');
                    const inPickupSel = document.getElementById('in-pickup-sel');
                    if (rowData.pickup && rowData.pickup !== '---') {
                        const pickupVal = String(rowData.pickup).trim();
                        if (inPickup) inPickup.value = pickupVal;
                        let addressExistsInSel = false;
                        if (inPickupSel) {
                            const want = pickupVal.toUpperCase();
                            for (let opt of inPickupSel.options) {
                                if ((opt.value || '').trim().toUpperCase() === want) {
                                    inPickupSel.value = opt.value;
                                    addressExistsInSel = true;
                                    break;
                                }
                            }
                        }
                        if (typeof window.togglePickupAddressMode === 'function') {
                            window.togglePickupAddressMode(addressExistsInSel ? 'list' : 'manual');
                        }
                        if (inPickup && inPickup.style.display !== 'none') inPickup.value = pickupVal;
                        else if (inPickupSel && addressExistsInSel) {
                            const want = pickupVal.toUpperCase();
                            for (let opt of inPickupSel.options) {
                                if ((opt.value || '').trim().toUpperCase() === want) {
                                    inPickupSel.value = opt.value;
                                    break;
                                }
                            }
                        }
                    }

                    const inType = document.getElementById('in-rel-type');
                    if (inType) inType.value = rowData.type || 'DRY';

                    const inCond = document.getElementById('in-rel-condition');
                    if (inCond) inCond.value = rowData.cond || 'USED';
                    const inGrade = document.getElementById('in-used-grade');
                    if (inGrade) {
                        inGrade.value = window.normalizeUsedGrade
                            ? window.normalizeUsedGrade(rowData.cond, rowData.grade)
                            : (rowData.grade || '');
                    }
                    if (window.syncUsedGradeUi) window.syncUsedGradeUi();
                }
                if (window.syncReleaseMetaLock) window.syncReleaseMetaLock();
                
                if (window.refreshTripArchiveStockUi) window.refreshTripArchiveStockUi();
            };
            window.autoPopulateFromRelease = autoPopulateFromRelease;

            const relGrade = document.getElementById('in-used-grade');
            const changeElements = [relSel, relMan, inSizeSelect, relType, relCond, relGrade];
            changeElements.forEach(el => {
                if (el) {
                    el.addEventListener('change', (e) => {
                        if (el === relSel || el === relMan || el === inSizeSelect) autoPopulateFromRelease();
                        else validateStockUI();
                    });
                }
            });

            const resetSizeOptionsVisibility = () => {
                if (!inSizeSelect) return;
                Array.from(inSizeSelect.options).forEach(opt => {
                    opt.hidden = false;
                    opt.style.display = '';
                    opt.disabled = !opt.value;
                });
            };

            const updateReleaseSizes = () => {
                if (!inSizeSelect) return;
                const selectedRel = (relMan && relMan.style.display !== 'none') ? relMan.value : (relSel ? relSel.value : '');
                const selectedRelType = relType?.value;
                const selectedRelCond = relCond?.value;

                if (!selectedRel || selectedRel === '---' || !window.currentReleases || window.currentReleases.length === 0) {
                    resetSizeOptionsVisibility();
                    return;
                }

                // Get all rows matching this release #, type, and condition
                const matchingRows = window.currentReleases.filter(r => r[0] === selectedRel && r[2] === selectedRelType && r[3] === selectedRelCond);

                Array.from(inSizeSelect.options).forEach(opt => {
                    const val = opt.value;
                    if (!val) {
                        opt.disabled = true;
                        opt.hidden = false;
                        opt.style.display = '';
                        return;
                    }

                    // Check if there is ANY stock for this specific variant
                    const specificRows = matchingRows.filter(r => (r[16] || '').trim() === val.trim());
                    let hasStock = false;

                    if (specificRows.length > 0) {
                        hasStock = specificRows.some(r => (parseInt(r[7]) || parseInt(r[9]) || parseInt(r[11])) > 0);
                    } else {
                        // Fallback: Check base size stock if no specific record exists
                        let idx = -1;
                        if (val.startsWith("20")) idx = 7;
                        else if (val.startsWith("40")) idx = 9;
                        else if (val.startsWith("45")) idx = 11;

                        if (idx !== -1) {
                            hasStock = matchingRows.some(r => (parseInt(r[idx]) || 0) > 0);
                        }
                    }

                    opt.disabled = !hasStock;
                    opt.hidden = !hasStock;
                    opt.style.display = hasStock ? '' : 'none';
                });
            };
            window.resetCalendarSizeOptions = resetSizeOptionsVisibility;
            window.updateReleaseSizes = updateReleaseSizes;

            if (relSel) relSel.addEventListener('change', updateReleaseSizes);
            if (relMan) relMan.addEventListener('input', updateReleaseSizes);
        };
        setupReleaseValidation();
        bindReleasePicker();

        function updateAddressDatalist() {
            const addressList = document.getElementById('address-list');
            if (window.currentTrips.length > 0 && addressList) {
                const rows = window.currentTrips;
                const storedValues = rows.map(r => r[7]).filter(val => val && val !== '---');
                const existingOptions = Array.from(addressList.options).map(opt => opt.value);
                const uniqueNewOnes = [...new Set(storedValues)].filter(val => !existingOptions.includes(val));
                uniqueNewOnes.forEach(addr => {
                    const opt = document.createElement('option'); opt.value = addr;
                    addressList.appendChild(opt);
                });
            }
        }

        async function loadTripToEdit(idx) {
            if (!window.currentTrips[idx]) return;
            const rowData = window.currentTrips[idx];

            editingIndex = idx;
            const tripId = rowData[0];
            if (!tripId || tripId === '---') {
                console.error("CRITICAL: Selected trip row is missing its TRIP_ID at index 0.", rowData);
            }
            editingTripDbId = tripId || null;
            window.editingTripDbId = editingTripDbId;
            window.pendingOrderPdfFile = null;

            // --- ON-DEMAND LOADING FOR HEAVY ASSETS ---
            if (editingTripDbId && typeof window.getTripDetails === 'function') {
                console.log("Fetching full details for trip:", editingTripDbId);
                const details = await window.getTripDetails(editingTripDbId);
                window._editingLoaded = null;
                if (details) {
                    // --- FRESHNESS: opening an order always reads its current DB version ---
                    // Remember the version we are editing (used to warn before overwriting
                    // someone else's changes). Needs trips.updated_at; without it nothing changes.
                    const dbVersion = details.updated_at || null;
                    window._editingLoaded = { id: editingTripDbId, version: dbVersion };
                    const cachedVersion = window._tripVersions ? window._tripVersions.get(editingTripDbId) : null;
                    if (dbVersion && cachedVersion && new Date(dbVersion).getTime() !== new Date(cachedVersion).getTime()) {
                        // The list on screen is older than the database: load the current values
                        try {
                            const fresh = mapTripToArray(details);
                            if (Array.isArray(fresh)) {
                                const pools = [window.currentTrips, window.allTripsUnfiltered, window.docsTripsCache];
                                pools.forEach(pool => {
                                    const target = (pool || []).find(t => t && t[0] === editingTripDbId);
                                    if (target) for (let i = 0; i < fresh.length; i++) target[i] = fresh[i];
                                });
                                for (let i = 0; i < fresh.length; i++) rowData[i] = fresh[i];
                            }
                        } catch (freshErr) {
                            console.warn('Could not refresh row from DB:', freshErr);
                        }
                        if (!window._tripVersions) window._tripVersions = new Map();
                        window._tripVersions.set(editingTripDbId, dbVersion);
                        if (typeof window.showCalendarNotice === 'function') {
                            window.showCalendarNotice('Esta orden fue modificada por otra persona. Se cargó la versión actual.');
                        }
                    }

                    if (Object.prototype.hasOwnProperty.call(details, 'route_stop')) {
                        const rs = parseInt(details.route_stop, 10);
                        const stopVal = (rs >= 1 && rs <= 99) ? rs : '';
                        rowData[92] = stopVal;
                        [window.currentTrips, window.allTripsUnfiltered, window.docsTripsCache].forEach(pool => {
                            const target = (pool || []).find(t => t && t[0] === editingTripDbId);
                            if (target) target[92] = stopVal;
                        });
                    }

                    rowData[54] = details.signature || '';
                    rowData[55] = Array.isArray(details.photos) ? details.photos : (typeof details.photos === 'string' ? JSON.parse(details.photos) : []);
                    rowData[56] = details.signature_driver || '';
                    rowData[78] = details.order_pdf_url || '';
                    rowData[79] = details.order_pdf_name || '';
                    if (Array.isArray(details.order_pdf_signatures)) {
                        rowData[80] = details.order_pdf_signatures;
                    } else if (typeof details.order_pdf_signatures === 'string') {
                        try { rowData[80] = JSON.parse(details.order_pdf_signatures || '[]') || []; }
                        catch (e) { rowData[80] = []; }
                    } else {
                        rowData[80] = [];
                    }
                }
            }

            // Make sure the release list is built (with this order's release kept selectable)
            // BEFORE filling the form; otherwise the saved release isn't in the dropdown yet.
            try {
                if (window.loadReleasesData) await window.loadReleasesData();
                if (window.loadReleaseHoldTrips) await window.loadReleaseHoldTrips();
            } catch (relLoadErr) {
                console.warn('Could not preload releases before editing:', relLoadErr);
            }
            if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();

            const fields = [
                'in-date', 'in-size', 'in-ncont', 'in-release', 'in-order', 'in-city', 'in-pickup',
                'in-delivery', 'in-doors', 'in-miles', 'in-customer',
                'in-yard', 'in-yardrate', 'in-priceperday', 'in-dateout', 'in-company', 'in-driver',
                'in-rate', 'in-paytype', 'in-sales', 'in-collect', 'in-amount', 'in-phone',
                'in-paiddriver', 'in-note',
                'in-mode', 'in-rent-price', 'in-sdaterent', 'in-nextdue', 'in-qty',
                'in-invoice-sent'
            ];

            fields.forEach((id, i) => {
                const el = document.getElementById(id);
                // The fields list has 30 items. The trip array mapping has 54 items.
                // We need to map the fields to their corresponding indices in rowData.
                let v;
                if (id === 'in-qty') {
                    v = rowData[53]; // Qty is index 53
                } else if (id === 'in-invoice-sent') {
                    v = rowData[57] || 'NO';
                } else {
                    v = rowData[i + 1];
                }

                if (el) {
                    if (id === 'in-release') {
                        // Hybrid Logic: Check if value exists in Select
                        const sel = document.getElementById('in-release-sel');
                        let exists = false;
                        let vMatched = '';
                        const vClean = (v || '').toString().trim();
                        let bestIdx = -1;
                        if (sel) {
                            const want = vClean.toUpperCase();
                            const wantSize = String(rowData[2] || '').trim().toUpperCase();
                            const wantType = String(rowData[44] || '').trim().toUpperCase();
                            const wantCond = String(rowData[45] || '').trim().toUpperCase();
                            let bestScore = -1;
                            for (let oi = 0; oi < sel.options.length; oi++) {
                                const opt = sel.options[oi];
                                if (!opt.value || opt.value.trim().toUpperCase() !== want) continue;
                                // Same release # can exist with several sizes/types: pick the order's own row
                                let score = 0;
                                const d = opt.dataset || {};
                                if (wantSize && String(d.size || '').trim().toUpperCase() === wantSize) score += 4;
                                if (wantType && String(d.type || '').trim().toUpperCase() === wantType) score += 1;
                                if (wantCond && String(d.cond || '').trim().toUpperCase() === wantCond) score += 1;
                                if (score > bestScore) { bestScore = score; bestIdx = oi; }
                            }
                            if (bestIdx >= 0) { exists = true; vMatched = sel.options[bestIdx].value; }
                        }
                        if (exists && vClean && vClean !== '---') {
                            toggleReleaseMode('list');
                            sel.selectedIndex = bestIdx;
                            el.value = vMatched;
                        } else if (!vClean || vClean === '---') {
                            // Empty release: keep the picker so adding one still auto-fills city/pickup/size
                            toggleReleaseMode('list');
                            if (sel) sel.selectedIndex = 0;
                            el.value = '';
                        } else {
                            // Release not in the stock list (external / old): show it as typed text
                            toggleReleaseMode('manual');
                            el.value = vClean;
                        }
                        if (window.syncReleasePickFace) window.syncReleasePickFace();
                    } else if (id === 'in-customer') {
                        // Hybrid Logic for Customer
                        const sel = document.getElementById('in-customer-sel');
                        let exists = false;
                        if (sel) {
                            for (let opt of sel.options) {
                                if (opt.value === v) { exists = true; break; }
                            }
                        }
                        if (exists && v !== '---' && v !== '') {
                            toggleCustomerMode('list');
                            sel.value = v;
                        } else {
                            toggleCustomerMode('manual');
                            el.value = (v === '---' || v === undefined || v === null) ? '' : v;
                        }
                    } else if (id === 'in-size') {
                        // Hybrid Logic for Size
                        const sel = document.getElementById('in-size-sel');
                        let exists = false;
                        if (sel) {
                            for (let opt of sel.options) {
                                if (opt.value === v) { exists = true; break; }
                            }
                        }
                        if (exists && v !== '---' && v !== '') {
                            toggleSizeMode('list');
                            sel.value = v;
                        } else {
                            toggleSizeMode('manual');
                            el.value = (v === '---' || v === undefined || v === null) ? '' : v;
                        }
                    } else if (id === 'in-pickup') {
                        // Hybrid Logic for Pickup Address
                        const sel = document.getElementById('in-pickup-sel');
                        const pickupVal = (v === '---' || v === undefined || v === null) ? '' : String(v).trim();
                        let exists = false;
                        let matched = '';
                        if (sel && pickupVal) {
                            const want = pickupVal.toUpperCase();
                            for (let opt of sel.options) {
                                if ((opt.value || '').trim().toUpperCase() === want) {
                                    exists = true;
                                    matched = opt.value;
                                    break;
                                }
                            }
                        }
                        if (exists && pickupVal) {
                            togglePickupAddressMode('list');
                            sel.value = matched;
                            el.value = pickupVal;
                        } else {
                            togglePickupAddressMode('manual');
                            el.value = pickupVal;
                        }
                    } else if (id === 'in-delivery') {
                        // Hybrid Logic for Delivery Address
                        const sel = document.getElementById('in-delivery-sel');
                        let exists = false;
                        if (sel) {
                            for (let opt of sel.options) {
                                if (opt.value === v) { exists = true; break; }
                            }
                        }
                        if (exists && v !== '---' && v !== '') {
                            if (typeof toggleDeliveryAddressMode === 'function') toggleDeliveryAddressMode('list');
                            sel.value = v;
                        } else {
                            if (typeof toggleDeliveryAddressMode === 'function') toggleDeliveryAddressMode('manual');
                            el.value = (v === '---' || v === undefined || v === null) ? '' : v;
                        }
                    } else if (id === 'in-note') {
                        let noteStr = (v === '---' || v === undefined || v === null) ? '' : v.toString();
                        if (noteStr.includes('[Storage Yard]')) {
                            noteStr = noteStr.replace('[Storage Yard] ', '').replace('[Storage Yard]', '').trim();
                        }
                        if (window.stripMoveTag) noteStr = window.stripMoveTag(noteStr);
                        el.value = noteStr;
                    } else {
                        el.value = (v === '---' || v === undefined || v === null) ? '' : v;
                    }
                }
            });
            // Final check to ensure stock label updates
            if (window.refreshTripArchiveStockUi) window.refreshTripArchiveStockUi();

            // Populate Release Type and Condition
            const typeVal = rowData[44] === '---' ? 'DRY' : (rowData[44] || 'DRY');
            const condVal = rowData[45] === '---' ? 'USED' : (rowData[45] || 'USED');
            if (document.getElementById('in-rel-type')) document.getElementById('in-rel-type').value = typeVal;
            if (document.getElementById('in-rel-condition')) document.getElementById('in-rel-condition').value = condVal;
            const gradeEl = document.getElementById('in-used-grade');
            if (gradeEl) {
                gradeEl.value = window.normalizeUsedGrade
                    ? window.normalizeUsedGrade(condVal, rowData[91])
                    : (rowData[91] || '');
            }
            if (window.syncUsedGradeUi) window.syncUsedGradeUi();
            if (window.syncReleaseMetaLock) window.syncReleaseMetaLock();

            // (Flags moved to end)



            // Set Checkboxes (Fixed Absolute Indices)
            if (document.getElementById('in-status-toggle')) {
                const sval = rowData[41] || 'PENDING_PAYMENT';
                const isFin = (sval === 'PAID' || sval === 'COMPLETE');
                document.getElementById('in-status-toggle').value = sval;
                updateStatusColor(sval);
            }
            if (typeof window.syncCalendarDriverStartUI === 'function') window.syncCalendarDriverStartUI();
            if (typeof window.syncCalendarRouteStopUI === 'function') window.syncCalendarRouteStopUI();
            if (typeof window.syncStopPayForm === 'function') window.syncStopPayForm(rowData);
            if (typeof window.syncNextDayConfirmBanner === 'function') window.syncNextDayConfirmBanner(rowData);

            document.getElementById('in-yardpaid').checked = (rowData[30] === 'PAID');
            document.getElementById('in-rentpaid').checked = (rowData[31] === 'PAID');
            document.getElementById('in-ratepaid').checked = (rowData[32] === 'PAID');
            const extraPaidEl = document.getElementById('in-trans-extrapaid');
            if (extraPaidEl) extraPaidEl.checked = (rowData[83] === 'PAID');
            const extraCashEl = document.getElementById('in-trans-extra-cash');
            if (extraCashEl) extraCashEl.checked = !!rowData[84] && rowData[84] !== 'false';
            const extraMethodEl = document.getElementById('in-trans-extra-pay-method');
            if (extraMethodEl) extraMethodEl.value = extraCashEl && extraCashEl.checked ? 'cash' : 'bank';
            const payMeta = window.parsePayMeta ? window.parsePayMeta(rowData[25]) : {};
            const rateFully = rowData[32] === 'PAID';
            const cashPaidEl = document.getElementById('in-rate-cash-paid');
            const bankPaidEl = document.getElementById('in-rate-bank-paid');
            if (cashPaidEl) cashPaidEl.checked = rateFully || !!payMeta.tc;
            if (bankPaidEl) bankPaidEl.checked = rateFully || !!payMeta.tb;
            document.getElementById('in-salespaid').checked = (rowData[33] === 'PAID');
            document.getElementById('in-amountpaid').checked = (rowData[34] === 'PAID');

            // Set Cash Method Flags
            document.getElementById('in-yard-cash').checked = (rowData[46] === true || rowData[46] === 'true');
            document.getElementById('in-rate-cash').checked = (rowData[47] === true || rowData[47] === 'true');
            document.getElementById('in-sales-cash').checked = (rowData[48] === true || rowData[48] === 'true');

            // Tax Settings
            const showTax = document.getElementById('in-showtax');
            if (showTax) {
                const tv = rowData[49];
                showTax.checked = (tv === true || tv === 'true' || tv === 'YES' || tv === 'on' || tv === 1);
            }
            const taxPerc = document.getElementById('in-taxpercent');
            if (taxPerc) {
                taxPerc.value = rowData[50] || 7;
            }

            // Hide Amounts on Receipt Settings
            const hideAmts = document.getElementById('in-hideamounts');
            if (hideAmts) {
                const hv = rowData[51];
                hideAmts.checked = (hv === true || hv === 'true' || hv === 'YES' || hv === 'on' || hv === 1);
            }
            const totalOnlyEl = document.getElementById('in-receipt-total-only');
            if (totalOnlyEl) {
                const tvOnly = rowData[97];
                totalOnlyEl.checked = (tvOnly === true || tvOnly === 'true' || tvOnly === 'YES' || tvOnly === 'on' || tvOnly === 1);
            }
            if (window.syncReceiptVisUi) window.syncReceiptVisUi();
            const needsProof = document.getElementById('in-needs-proof');
            if (needsProof) {
                const pv = rowData[93];
                needsProof.checked = !(pv === false || pv === 'false' || pv === 0 || pv === '0');
            }

            // Set Tax Paid Checkbox (Index 52)
            const taxPaid = document.getElementById('in-taxpaid');
            if (taxPaid) {
                taxPaid.checked = (rowData[52] === 'PAID');
            }

            // Removed DRIVER Payout Status as requested

            const emailInput = document.getElementById('in-email');
            if (emailInput) {
                const ev = rowData[36]; // Correctly mapped to index 36 from mapTripToArray
                emailInput.value = (ev === '---' || ev === undefined || ev === null) ? '' : ev;
            }

            // Price per Day (Index 14 in mapTripToArray)
            const ppdInput = document.getElementById('in-priceperday');
            if (ppdInput) {
                ppdInput.value = (rowData[14] === undefined || rowData[14] === null) ? 0 : rowData[14];
            }

            // Booking Number (Index 65)
            const bookingInput = document.getElementById('in-booking');
            if (bookingInput) {
                bookingInput.value = (rowData[65] && rowData[65] !== '---') ? rowData[65] : '';
            }

            // Populate Split Payment Amounts
            const splits = [
                { type: 'rate', cashIdx: 66, bankIdx: 67 },
                { type: 'yard', cashIdx: 68, bankIdx: 69 },
                { type: 'sales', cashIdx: 70, bankIdx: 71 },
                { type: 'amount', cashIdx: 72, bankIdx: 73 }
            ];
            
            splits.forEach(s => {
                const cashAmt = parseFloat(rowData[s.cashIdx]) || 0;
                const bankAmt = parseFloat(rowData[s.bankIdx]) || 0;
                const totalSplit = cashAmt + bankAmt;
                const payMethodSelect = document.getElementById(`in-${s.type}-pay-method`);
                const cashCheckbox = document.getElementById(s.type === 'amount' ? 'in-amount-cash' : `in-${s.type}-cash`);
                const cInput = document.getElementById(`in-${s.type}-cash-amt`);
                const bInput = document.getElementById(`in-${s.type}-bank-amt`);

                if (s.type === 'amount') {
                    if (cashAmt > 0.009 && bankAmt > 0.009) {
                        if (payMethodSelect) payMethodSelect.value = 'split';
                        if (cInput) cInput.value = cashAmt;
                        if (bInput) bInput.value = bankAmt;
                    } else if (cashAmt > 0.009) {
                        if (payMethodSelect) payMethodSelect.value = 'cash';
                        if (cInput) cInput.value = '';
                        if (bInput) bInput.value = '';
                    } else {
                        if (payMethodSelect) payMethodSelect.value = 'bank';
                        if (cInput) cInput.value = '';
                        if (bInput) bInput.value = '';
                    }
                } else if (totalSplit > 0) {
                    if (payMethodSelect) payMethodSelect.value = 'split';
                    if (cInput) cInput.value = cashAmt > 0 ? cashAmt : '';
                    if (bInput) bInput.value = bankAmt > 0 ? bankAmt : '';
                } else {
                    const isCash = cashCheckbox ? cashCheckbox.checked : false;
                    if (payMethodSelect) payMethodSelect.value = isCash ? 'cash' : 'bank';
                    if (cInput) cInput.value = '';
                    if (bInput) bInput.value = '';
                }
                
                if (window.toggleSplit) window.toggleSplit(s.type);
            });

            // Truck / Trailer (Indices 44, 45 ignored for Trips UI)

            // Refresh UI States
            toggleModeFields();
            updateDriverCommission();
            if (window.filterDriversByCompany) window.filterDriversByCompany();

            // FIX: Re-apply the driver value because the initial set in the loop failed
            // due to the options not being populated yet for the selected company.
            const driverInput = document.getElementById('in-driver');
            const expectedDriver = rowData[17];
            if (driverInput && expectedDriver && expectedDriver !== '---') {
                driverInput.value = expectedDriver;
            }
            if (window.fillCashSplitFromRow) {
                window.fillCashSplitFromRow(rowData);
            } else if (window.selectCashCollector) {
                window.selectCashCollector((rowData[76] || '').toString().toLowerCase() === 'driver' ? 'driver' : 'office');
            }
            if (window.refreshCashCollectorUi) window.refreshCashCollectorUi();
            setTripArchiveButton({ label: 'Update order', isUpdate: true, disabled: false, opacity: 1, title: 'Save changes to this trip' });
            if (window.refreshTripArchiveStockUi) window.refreshTripArchiveStockUi();

            // Populate Yard Services Dynamic List
            const listContainer = document.getElementById('yard-services-list');
            if (listContainer) {
                listContainer.innerHTML = '';
                try {
                    const yardVal = rowData[12];
                    if (yardVal && typeof yardVal === 'string' && yardVal.startsWith('[')) {
                        const services = JSON.parse(yardVal);
                        if (Array.isArray(services) && services.length > 0) {
                            services.forEach(s => {
                                if (window.addYardServiceRow) window.addYardServiceRow(s.desc, s.price);
                            });
                        }
                    }
                } catch(e) {
                    console.error("Error parsing yard services", e);
                }
            }
            const extraList = document.getElementById('trans-extras-list');
            if (extraList) {
                extraList.innerHTML = '';
                const extras = window.parseTransExtras
                    ? window.parseTransExtras(rowData[81])
                    : [];
                extras.forEach(s => {
                    if (window.addTransExtraRow) window.addTransExtraRow(s.desc, s.price);
                });
                if (window.calculateTransExtrasTotal) window.calculateTransExtrasTotal();
            }
            window.loadTripToEdit = loadTripToEdit;

            // --- FINAL FLAG RESTORATION (Moved to end for robustness) ---
            const isYardChecked = (rowData[12] === 'YES' || (typeof rowData[12] === 'string' && rowData[12].startsWith('[')));
            const isTransChecked = (rowData[42] === 'YES');
            const isSalesChecked = (rowData[43] === 'YES');
            const isToYardChecked = !!rowData[62];
            const containerSource = rowData[58] || 'RELEASE';
            const yardItemId = rowData[59];

            if (document.getElementById('in-flag1')) document.getElementById('in-flag1').checked = isYardChecked;
            if (document.getElementById('in-flag2')) document.getElementById('in-flag2').checked = isTransChecked;
            if (document.getElementById('in-flag3')) document.getElementById('in-flag3').checked = isSalesChecked;
            if (document.getElementById('in-move-to-yard')) document.getElementById('in-move-to-yard').checked = isToYardChecked;
            
            if (isToYardChecked && window.db) {
                const searchOrder = (rowData[5] || rowData[4] || '').trim();
                const searchCont = (rowData[3] || '').trim().toUpperCase();
                if (searchOrder && searchOrder !== '---' && searchCont && searchCont !== '---') {
                    window.db.from('yard_stock')
                        .select('lift_cost')
                        .ilike('origin_release', searchOrder)
                        .eq('container_no', searchCont)
                        .or('is_deleted.eq.false,is_deleted.is.null')
                        .limit(1)
                        .then(({data, error}) => {
                            if (!error && data && data.length > 0 && document.getElementById('in-liftcost')) {
                                document.getElementById('in-liftcost').value = data[0].lift_cost || '';
                            }
                        });
                }
            }

            let isRentalChecked = (rowData[26] === 'RENT');
            let activeRental = null;
            if (!isRentalChecked && window.currentRentals) {
                const searchOrder = (rowData[5] || rowData[4] || '').trim().toLowerCase();
                const searchCont = (rowData[3] || '').trim().toLowerCase();
                if (searchCont && searchCont !== '---') {
                    activeRental = window.currentRentals.find(r => {
                        const rCont = (r.container_no || '').trim().toLowerCase();
                        if (rCont !== searchCont) return false;
                        
                        const rOrder = (r.order_number || r.release_no || '').trim().toLowerCase();
                        if (rOrder === searchOrder) return true;
                        
                        if (searchOrder.startsWith('ord-') && (rOrder === '' || rOrder === '---')) return true;
                        
                        return false;
                    });
                    if (activeRental) isRentalChecked = true;
                }
            } else if (isRentalChecked && window.currentRentals) {
                const searchOrder = (rowData[5] || rowData[4] || '').trim().toLowerCase();
                const searchCont = (rowData[3] || '').trim().toLowerCase();
                activeRental = window.currentRentals.find(r => {
                    const rCont = (r.container_no || '').trim().toLowerCase();
                    if (rCont !== searchCont) return false;
                    const rOrder = (r.order_number || r.release_no || '').trim().toLowerCase();
                    if (rOrder === searchOrder) return true;
                    if (searchOrder.startsWith('ord-') && (rOrder === '' || rOrder === '---')) return true;
                    return false;
                });
            }
            if (document.getElementById('in-move-to-rentals')) {
                document.getElementById('in-move-to-rentals').checked = isRentalChecked;
                if (isRentalChecked && document.getElementById('rent-price-group')) {
                    document.getElementById('rent-price-group').style.display = 'block';
                }
            }
            if (document.getElementById('in-time-rent')) {
                document.getElementById('in-time-rent').value = (activeRental && activeRental.time_rent) ? activeRental.time_rent : 'monthly';
            }

            if (window.toggleToYardDestSelect) window.toggleToYardDestSelect();
            const destSel = document.getElementById('in-to-yard-dest');
            if (destSel) {
                const noteVal = rowData[25] || '';
                const isStorageNote = noteVal.includes('[Storage Yard]');
                
                if (isStorageNote) {
                    destSel.value = 'STORAGE';
                    destSel.style.display = 'inline-block';
                } else if (isToYardChecked && yardItemId) {
                    const isStorage = window.isYardItemInStorage ? window.isYardItemInStorage(yardItemId) : false;
                    destSel.value = isStorage ? 'STORAGE' : 'RPTULIPAN';
                } else {
                    destSel.value = 'RPTULIPAN';
                }
            }

            if (typeof window.setContainerSource === 'function') {
                window.setContainerSource(containerSource);
            }
            if (document.getElementById('in-yard-item-id')) {
                document.getElementById('in-yard-item-id').value = yardItemId || '';
            }
            if (yardItemId && (containerSource === 'YARD' || containerSource === 'STORAGE')) {
                const sel = document.getElementById('in-yard-stock-sel');
                if (sel) {
                    sel.value = yardItemId;
                }
            }

            if (window.toggleYardRate) window.toggleYardRate({ clearValues: false });
            if (window.toggleTransport) window.toggleTransport({ clearValues: false });
            if (window.toggleSalesPrice) window.toggleSalesPrice({ clearValues: false });

            if (typeof window.applyCalendarArLock === 'function') {
                await window.applyCalendarArLock(editingTripDbId);
            }

            const followOn = window.isFollowOnTrip && window.isFollowOnTrip(rowData);
            const orderEl = document.getElementById('in-order');
            if (orderEl) orderEl.readOnly = !!followOn;
            if (followOn) {
                const salesFlag = document.getElementById('in-flag3');
                if (salesFlag) {
                    salesFlag.checked = false;
                    if (window.toggleSalesPrice) window.toggleSalesPrice();
                }
            }
            if (typeof window.renderOrderMovesPanel === 'function') {
                window.renderOrderMovesPanel(tripId);
            }
            if (typeof window.syncCalendarRowToSelectedMove === 'function') {
                window.syncCalendarRowToSelectedMove(tripId);
            }
            if (window.renderCalendarOrderPdf) window.renderCalendarOrderPdf();

            window.scrollTo({ top: 0, behavior: 'smooth' });
        }

        window.localCalendarToday = function () {
            const d = new Date();
            return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        };

        window.pickCalendarFocusMove = function (moves, opts) {
            const list = (moves || []).filter(Boolean);
            if (!list.length) return null;
            const today = (opts && opts.today) || window.localCalendarToday();
            const dateFrom = opts && opts.dateFrom;
            const dateTo = opts && opts.dateTo;
            const isDone = (m) => {
                const st = (m[41] || '').toUpperCase();
                return st === 'COMPLETE' || st === 'PAID';
            };
            const day = (m) => (m[1] || '').toString().split('T')[0];
            const pending = list.filter(m => !isDone(m));
            const inRange = (m) => {
                const d = day(m);
                if (!d) return false;
                if (dateFrom && d < dateFrom) return false;
                if (dateTo && d > dateTo) return false;
                return true;
            };
            const pendingToday = pending.filter(m => day(m) === today);
            if (pendingToday.length) return pendingToday[0];
            const pendingInRange = pending.filter(inRange);
            if (pendingInRange.length) return pendingInRange[0];
            if (pending.length) {
                return pending.slice().sort((a, b) => String(day(a)).localeCompare(String(day(b))))[0];
            }
            return list[0];
        };

        window.syncCalendarRowToSelectedMove = function (selectedId) {
            if (!selectedId || typeof window.getMoveFamily !== 'function') return;
            const fam = window.getMoveFamily(selectedId);
            const parent = (fam.moves || []).find(m => m[0] === fam.parentId);
            const view = (fam.moves || []).find(m => m[0] === selectedId) || parent;
            if (!parent || !view) return;
            const tr = document.querySelector('#table-body tr[data-tripid="' + fam.parentId + '"]');
            if (!tr) return;
            const cells = tr.querySelectorAll('td');
            const fmt = window.formatDateMMDDYYYY;
            const setTxt = (i, v) => { if (cells[i]) cells[i].textContent = (v && v !== '---') ? v : ''; };
            setTxt(0, fmt(view[1]));
            setTxt(7, view[7]);
            setTxt(8, view[8]);
            setTxt(9, view[9]);
            setTxt(10, view[10]);
            setTxt(18, view[16]);
            if (cells[19]) {
                const famMoves = (fam.moves && fam.moves.length > 1) ? fam.moves : [view];
                cells[19].innerHTML = (typeof window.calendarDriverCellHtml === 'function')
                    ? window.calendarDriverCellHtml(view, famMoves, fam.parentId)
                    : ((view[17] && view[17] !== '---') ? view[17] : '');
            }
            if (cells[21]) {
                const pay = (parseFloat(String(view[24]).replace(/[$,]/g, '')) || 0) * (parseInt(view[53]) || 1);
                cells[21].textContent = `$${pay.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
            }
        };

        window.renderOrderMovesPanel = function (tripId) {
            const panel = document.getElementById('order-moves-panel');
            const tabs = document.getElementById('order-moves-tabs');
            const parentHid = document.getElementById('in-parent-trip-id');
            if (!panel || !tabs) return;
            if (!tripId || typeof window.getMoveFamily !== 'function') {
                panel.style.display = 'none';
                if (parentHid) parentHid.value = '';
                return;
            }
            const fam = window.getMoveFamily(tripId);
            panel.style.display = 'block';
            if (parentHid) parentHid.value = fam.parentId || '';
            tabs.innerHTML = (fam.moves || []).map((m) => {
                const seq = window.getMoveSeq(m, fam.parentId);
                const st = (m[41] || '').toUpperCase();
                const done = st === 'COMPLETE' || st === 'PAID';
                const drv = (m[17] && m[17] !== '---') ? m[17] : 'No driver';
                const from = (m[7] && m[7] !== '---') ? m[7] : '—';
                const to = (m[8] && m[8] !== '---') ? m[8] : '—';
                const active = m[0] === tripId;
                const pay = parseFloat(String(m[39] || m[24] || 0).replace(/[$,]/g, '')) || 0;
                const stopN = (typeof window.getTripRouteStop === 'function') ? window.getTripRouteStop(m) : 0;
                const stopChip = stopN
                    ? ` <span class="trip-route-stop-badge">${stopN}</span>`
                    : (done ? '' : ' <span style="font-size:0.65rem;font-weight:800;color:#b45309;">no stop</span>');
                const isExtra = m[0] !== fam.parentId;
                const canDelete = typeof window.isAdmin === 'function' && window.isAdmin();
                const delBtn = (isExtra && canDelete)
                    ? `<button type="button" title="Delete this move" onclick="event.stopPropagation(); window.deleteExtraMove('${m[0]}')" style="flex-shrink:0;border:none;background:#fee2e2;color:#b91c1c;border-radius:6px;padding:6px 8px;cursor:pointer;font-weight:800;"><i class="fas fa-trash"></i></button>`
                    : '';
                return `<div onclick="window.switchOrderMove('${m[0]}')" style="display:flex;align-items:flex-start;gap:8px;text-align:left;padding:8px;border-radius:8px;border:2px solid ${active ? '#ea580c' : '#fed7aa'};background:${active ? '#fff' : '#fffbeb'};cursor:pointer;font-size:0.72rem;width:100%;box-sizing:border-box;">
                    <div style="flex:1;min-width:0;">
                        <b>Move ${seq}</b> · <span style="font-weight:800;color:${done ? '#15803d' : '#b91c1c'};">${done ? 'Complete' : 'Pending'}</span>${stopChip}
                        ${pay > 0 ? ` · driver $${pay.toFixed(2)}` : ''}
                        <br><span style="color:#9a3412;font-weight:700;">${drv}</span>
                        <br><span style="color:#64748b;">${from} → ${to}</span>
                    </div>
                    ${delBtn}
                </div>`;
            }).join('');
        };

        window.switchOrderMove = function (id) {
            if (!id || !window.currentTrips) return;
            const idx = window.currentTrips.findIndex(t => t[0] === id);
            if (idx >= 0) loadTripToEdit(idx);
        };

        window.deleteExtraMove = async function (moveId) {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role !== 'admin') {
                alert('Only an administrator can delete extra moves.');
                return;
            }
            const row = (window.currentTrips || []).find(t => t[0] === moveId);
            if (!row || !window.isFollowOnTrip(row)) {
                alert('Only extra moves (2, 3, …) can be deleted here, not the main order.');
                return;
            }
            const seq = window.parseMoveMeta(row[25]).seq || '?';
            if (!confirm('Delete Move ' + seq + '?\nThe order stays. Customer billing and Move 1 are not changed.')) return;
            try {
                await deleteTrip(moveId);
                if (window.currentTrips) window.currentTrips = window.currentTrips.filter(t => t[0] !== moveId);
                if (window.allTripsUnfiltered) window.allTripsUnfiltered = window.allTripsUnfiltered.filter(t => t[0] !== moveId);
                const parentId = window.parseMoveMeta(row[25]).parentId;
                await loadTableData(window.currentTrips);
                const pIdx = window.currentTrips.findIndex(t => t[0] === parentId);
                if (pIdx >= 0) await loadTripToEdit(pIdx);
                else if (window.resetForm) window.resetForm();
            } catch (err) {
                console.error('deleteExtraMove', err);
                alert('Could not delete: ' + (err.message || err));
            }
        };

        window.addNextMove = async function () {
            if (!editingTripDbId) {
                alert('Open the order first, then add the next move.');
                return;
            }
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                alert('Students cannot create or modify calendar orders.');
                return;
            }
            const fam = window.getMoveFamily(editingTripDbId);
            const parent = (fam.moves || []).find(m => m[0] === fam.parentId)
                || window.currentTrips.find(t => t[0] === editingTripDbId);
            if (!parent) {
                alert('No se encontró la orden.');
                return;
            }
            const last = fam.moves[fam.moves.length - 1] || parent;
            const nextSeq = Math.max(2, (fam.moves || []).length + 1);
            const newTripId = window.newTripIdForDb();
            const today = new Date();
            const todayStrLocal = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0');

            const clone = [...parent];
            clone[0] = newTripId;
            clone[1] = todayStrLocal;
            clone[5] = parent[5];
            clone[7] = (last[8] && last[8] !== '---') ? last[8] : last[7];
            clone[8] = '';
            clone[10] = 0;
            clone[13] = 0;
            clone[18] = 0;
            clone[20] = 0;
            clone[22] = 0;
            clone[24] = 0;
            clone[25] = window.stampMoveNote(
                'Next move. Do not charge the customer again.',
                fam.parentId || parent[0],
                nextSeq
            );
            clone[30] = 'PEND';
            clone[31] = 'PEND';
            clone[32] = 'PEND';
            clone[33] = 'PEND';
            clone[34] = 'PEND';
            clone[35] = '$0.00';
            clone[39] = 0;
            clone[40] = false;
            clone[41] = 'PENDING_PAYMENT';
            clone[42] = 'YES';
            clone[43] = 'NO';
            clone[52] = 'PEND';
            clone[54] = '';
            clone[55] = [];
            clone[56] = '';
            clone[57] = 'NO';
            clone[60] = window.userEmail || '---';
            clone[62] = false;
            clone[63] = null;
            clone[64] = 0;
            clone[74] = false;
            clone[17] = '---';
            if (clone.length > 75) clone[75] = null;
            clone[81] = '[]';
            clone[82] = 0;
            clone[83] = 'PEND';
            clone[84] = false;
            clone[85] = '';
            clone[86] = '';
            clone[87] = '';
            clone[88] = '';
            clone[89] = '';
            clone[90] = '';
            clone[92] = '';
            clone[93] = false;
            clone[94] = '';

            try {
                const dbObj = mapArrayToTrip(clone);
                dbObj.trip_id = newTripId;
                dbObj.has_sales = 'NO';
                dbObj.sales_price = 0;
                dbObj.has_trans = 'YES';
                dbObj.trans_extras = '[]';
                dbObj.trans_extras_rate = 0;
                dbObj.st_trans_extra = 'PEND';
                dbObj.xe_cash = false;
                dbObj.deduct_stock = false;
                dbObj.note = clone[25];
                delete dbObj.invoice_sent;
                delete dbObj.invoice_last_sent;
                delete dbObj.invoice_reminder_count;
                delete dbObj.invoiced_services;

                const { error: rpcErr } = await db.rpc('sync_order_with_yard', {
                    p_trip_id: newTripId,
                    p_trip_data: dbObj,
                    p_order_no: parent[5] || '---',
                    p_is_finalized: false,
                    p_move_to_yard: false,
                    p_yard_data: {
                        container_no: (clone[3] || '---').toString().trim().toUpperCase(),
                        size: clone[2] || '---',
                        type: (clone[44] === '---' ? 'DRY' : clone[44]) || 'DRY',
                        condition: (clone[45] === '---' ? 'USED' : clone[45]) || 'USED',
                        origin_release: parent[5] || '---',
                        notes: clone[25],
                        customer_name: clone[11] || '---',
                        customer_phone: (clone[23] === '---' ? '' : clone[23]) || '',
                        daily_rate: 0,
                        liftCostStr: ''
                    }
                });
                if (rpcErr) throw rpcErr;

                const { trip_id: _ignoredId, ...masterPayload } = dbObj;
                masterPayload.move_to_yard = false;
                const { error: upErr } = await db.from('trips').update(masterPayload).eq('trip_id', newTripId);
                if (upErr) throw upErr;

                if (!window.currentTrips) window.currentTrips = [];
                window.currentTrips.push(clone);
                if (!window.allTripsUnfiltered) window.allTripsUnfiltered = [];
                window.allTripsUnfiltered.push(clone);

                await loadTableData(window.currentTrips);
                const idx = window.currentTrips.findIndex(t => t[0] === newTripId);
                if (idx >= 0) await loadTripToEdit(idx);
                alert('Move ' + nextSeq + ' created on the same order. Fill in driver, destination (port), and driver pay. The customer is not charged again.');
            } catch (err) {
                console.error('addNextMove', err);
                alert('Could not create the next move: ' + (err.message || err));
            }
        };

        window.stampCalendarFamilyFinance = function (tr, familyMoves) {
            const moves = (familyMoves && familyMoves.length) ? familyMoves : [];
            const companies = [];
            const rateBy = {};
            const paidBy = {};
            const driverBy = {};
            const moveFinance = [];
            let rateSum = 0;
            moves.forEach(m => {
                const co = (m[16] || '').toString().trim() || '---';
                if (co && co !== '---' && !companies.some(c => c.toLowerCase() === co.toLowerCase())) companies.push(co);
                const rate = parseFloat(String(m[18] == null ? '' : m[18]).replace(/[$,]/g, '')) || 0;
                const extra = window.transExtrasTotal ? window.transExtrasTotal(m) : (parseFloat(m[82]) || 0);
                const paid = parseFloat(String(m[24] == null ? '' : m[24]).replace(/[$,]/g, '')) || 0;
                const drv = (m[17] || '').toString().trim();
                const transTotal = rate + extra;
                rateBy[co] = (rateBy[co] || 0) + transTotal;
                paidBy[co] = (paidBy[co] || 0) + paid;
                rateSum += transTotal;
                if (drv && drv !== '---') {
                    driverBy[co] = driverBy[co] ? (driverBy[co] + ' | ' + drv) : drv;
                }
                moveFinance.push({
                    c: co,
                    d: String(m[1] || '').split('T')[0],
                    r: transTotal,
                    p: paid,
                    v: drv,
                    s: (typeof window.getTripRouteStop === 'function') ? window.getTripRouteStop(m) : 0
                });
            });
            tr.dataset.companies = companies.join('|');
            tr.dataset.rateByCompany = JSON.stringify(rateBy);
            tr.dataset.paidByCompany = JSON.stringify(paidBy);
            tr.dataset.driverByCompany = JSON.stringify(driverBy);
            tr.dataset.moveFinance = JSON.stringify(moveFinance);
            tr.dataset.rateval = String(rateSum);
            return { companies, rateBy, paidBy, driverBy, rateSum };
        };

        window.ensureLinkedMovesLoaded = async function (mappedTrips) {
            if (!mappedTrips || !mappedTrips.length || !window.db) return mappedTrips || [];
            const orderNos = [...new Set(mappedTrips.map(t => String(t[5] || '').trim()).filter(o => o && o !== '---'))];
            if (!orderNos.length) return mappedTrips;
            const byId = new Map(mappedTrips.map(t => [t[0], t]));
            try {
                // Step 1 (light): which trips share these order numbers? Only ids come back,
                // so rows we already downloaded are NOT downloaded a second time.
                // Order numbers go in chunks to keep the request URL short.
                const CHUNK = 120;
                const chunks = [];
                for (let i = 0; i < orderNos.length; i += CHUNK) chunks.push(orderNos.slice(i, i + CHUNK));
                const lightResults = await Promise.all(chunks.map(part =>
                    window.db.from('trips')
                        .select('trip_id')
                        .in('order_no', part)
                        .or('is_deleted.eq.false,is_deleted.is.null')
                ));
                const missingIds = new Set();
                lightResults.forEach(res => {
                    if (res.error) throw res.error;
                    (res.data || []).forEach(r => {
                        if (r.trip_id && !byId.has(r.trip_id)) missingIds.add(r.trip_id);
                    });
                });

                // Step 2: download full rows only for the linked moves we are missing.
                const missing = Array.from(missingIds);
                for (let i = 0; i < missing.length; i += CHUNK) {
                    const { data, error } = await window.db.from('trips')
                        .select('*')
                        .in('trip_id', missing.slice(i, i + CHUNK));
                    if (error) throw error;
                    (data || []).forEach(raw => {
                        const arr = mapTripToArray(raw);
                        if (arr[0] && !byId.has(arr[0])) byId.set(arr[0], arr);
                        if (raw.updated_at && window._tripVersions) window._tripVersions.set(raw.trip_id, raw.updated_at);
                    });
                }
            } catch (e) {
                console.warn('ensureLinkedMovesLoaded', e);
            }
            return Array.from(byId.values());
        };

        let lastDateFrom = null;
        let lastDateTo = null;
        let isLoadingTable = false;
        // A reload asked for while another one is running is remembered (not dropped) and
        // runs when the current one ends, so the LAST date the user picked always wins.
        let queuedReload = false;
        let queuedReloadForce = false;
        let queuedReloadPreloaded = null;
        let calendarFetchAbort = null;
        let calendarIdleWaiters = [];
        window._tripVersions = window._tripVersions || new Map(); // trip_id -> updated_at (when the column exists)

        function isAbortErr(err) {
            if (!err) return false;
            const msg = String(err.message || err);
            return err.name === 'AbortError' || /abort(ed)?/i.test(msg);
        }
        function abortCalendarFetch() {
            if (!calendarFetchAbort) return;
            try { calendarFetchAbort.abort(); } catch (e) { /* ignore */ }
            calendarFetchAbort = null;
        }
        function resolveCalendarIdle() {
            if (isLoadingTable || queuedReload) return;
            const waiters = calendarIdleWaiters.splice(0);
            waiters.forEach(fn => fn());
        }
        window.whenCalendarLoadIdle = function () {
            if (!isLoadingTable && !queuedReload) return Promise.resolve();
            return new Promise(resolve => calendarIdleWaiters.push(resolve));
        };

        // --- Loading / error feedback for the Calendar table ---
        function setCalendarLoading(on, text) {
            const container = document.getElementById('calendar-table-container');
            if (container) container.classList.toggle('calendar-loading', !!on);
            const banner = document.getElementById('calendar-status-banner');
            if (!banner) return;
            if (on) {
                banner.className = 'calendar-status-banner loading';
                banner.innerHTML = '<i class="fas fa-spinner fa-spin"></i> ' + (text || 'Cargando órdenes…');
                banner.style.display = 'flex';
                const countEl = document.getElementById('order-count-display');
                if (countEl) countEl.textContent = '…';
            } else if (banner.classList.contains('loading')) {
                banner.style.display = 'none';
            }
        }
        function showCalendarLoadError(message) {
            const banner = document.getElementById('calendar-status-banner');
            if (!banner) return;
            banner.className = 'calendar-status-banner error';
            banner.innerHTML = '<i class="fas fa-exclamation-triangle"></i> <span></span> ' +
                '<button type="button" onclick="window.refreshCalendarModule && window.refreshCalendarModule()">Reintentar</button>';
            banner.querySelector('span').textContent = message;
            banner.style.display = 'flex';
        }
        function hideCalendarStatusBanner() {
            const banner = document.getElementById('calendar-status-banner');
            if (banner) banner.style.display = 'none';
        }
        // Non-blocking info message (auto-hides). Used when another person changed something.
        let _calendarNoticeTimer = null;
        window.showCalendarNotice = function (message, ms) {
            const banner = document.getElementById('calendar-status-banner');
            if (!banner || banner.classList.contains('loading') || banner.classList.contains('error')) return;
            banner.className = 'calendar-status-banner notice';
            banner.innerHTML = '<i class="fas fa-sync-alt"></i> <span></span>';
            banner.querySelector('span').textContent = message;
            banner.style.display = 'flex';
            clearTimeout(_calendarNoticeTimer);
            _calendarNoticeTimer = setTimeout(() => {
                if (banner.classList.contains('notice')) banner.style.display = 'none';
            }, ms || 9000);
        };
        window.checkTripEditConflict = async function () {
            return true;
        };
        window.markCalendarSynced = function () {
            window._calendarSyncedAt = Date.now();
            if (typeof window.updateCalendarSyncLabel === 'function') window.updateCalendarSyncLabel();
        };

        // "Actualizado hace X min" next to the Refresh button
        window.updateCalendarSyncLabel = function () {
            const el = document.getElementById('calendar-sync-label');
            if (!el) return;
            const t = window._calendarSyncedAt;
            if (!t) { el.textContent = ''; return; }
            const secs = Math.max(0, Math.round((Date.now() - t) / 1000));
            const ago = secs < 60 ? 'a few seconds ago' : (Math.round(secs / 60) + ' min ago');
            el.textContent = 'Updated ' + ago + (window._tripsDeltaActive ? ' · auto' : '');
            el.classList.toggle('stale', secs > 180 && !window._tripsDeltaActive);
        };
        if (!window._calendarSyncLabelTimer) {
            window._calendarSyncLabelTimer = setInterval(() => window.updateCalendarSyncLabel(), 20000);
        }

        const readCalendarDateInputs = () => ({
            from: document.getElementById('f-from-date')?.value || null,
            to: document.getElementById('f-to-date')?.value || null
        });

        async function loadTableData(preloadedData = null, force = false) {
            window.loadTableData = loadTableData;
            if (isLoadingTable) {
                // Newest request wins: cancel the download in progress (month query, etc.)
                // so Clear All / a new date range / Refresh are not stuck behind it.
                abortCalendarFetch();
                queuedReload = true;
                queuedReloadForce = queuedReloadForce || !!force;
                if (preloadedData && !queuedReloadForce) queuedReloadPreloaded = preloadedData;
                else if (queuedReloadForce) queuedReloadPreloaded = null;
                return window.whenCalendarLoadIdle();
            }

            const dateFrom = document.getElementById('f-from-date')?.value || null;
            const dateTo   = document.getElementById('f-to-date')?.value || null;

            // Clear All (empty dates): reuse the last unfiltered list. Do not download
            // "latest 300" again — Refresh is the button that asks the database.
            if (!force && !preloadedData && !dateFrom && !dateTo
                && window.allTripsUnfiltered && window.allTripsUnfiltered.length) {
                preloadedData = window.allTripsUnfiltered;
            }

            // Cache check: if exact date range was already queried and cache exists, but table has no rows, we reuse the cache instead of querying Supabase.
            const hasRows = document.getElementById('table-body')?.children.length > 0;
            if (!force && !preloadedData && window.currentTrips && window.currentTrips.length > 0 && lastDateFrom === dateFrom && lastDateTo === dateTo) {
                if (hasRows) {
                    // Table already shows this range. Never leave the "loading" overlay on
                    // (a queued reload used to hit this return and freeze the rows faded).
                    setCalendarLoading(false);
                    return;
                } else {
                    preloadedData = window.currentTrips;
                }
            }

            isLoadingTable = true;
            window._calendarLoading = true;
            const goesToNetwork = !preloadedData;
            if (goesToNetwork) {
                setCalendarLoading(true, (dateFrom || dateTo) ? 'Cargando órdenes del rango seleccionado…' : 'Cargando órdenes…');
            }
            // Accounts Receivable loads IN PARALLEL with the trips query (it used to run first,
            // one after the other). We only wait for it right before painting the table.
            let receivablesPromise = null;
            if (typeof window.loadReceivables === 'function' && !window._recvLoadedOnce) {
                receivablesPromise = window.loadReceivables();
            }
            // Sync marker for the "who changed what" polling (see realtime-sync.js)
            const deltaPrepare = (goesToNetwork && typeof window.tripsDeltaPrepare === 'function')
                ? window.tripsDeltaPrepare() : null;

            const logisticsBody = document.getElementById('table-body');
            if (!logisticsBody) { isLoadingTable = false; window._calendarLoading = false; setCalendarLoading(false); return; }
            
            // Re-bind sidebar lookups if needed (failsafe for early script execution)
            if (typeof setupReleaseValidation === 'function') setupReleaseValidation();

            // Fetch from Supabase OR use preloaded data
            try {
                let data;
                let isAlreadyMapped = false;
                if (preloadedData) {
                    if (Array.isArray(preloadedData[0])) {
                        data = preloadedData;
                        isAlreadyMapped = true;
                    } else {
                        data = preloadedData;
                    }
                    
                    // Keep a trip if ITS date or a linked move's date is in range
                    if (dateFrom || dateTo) {
                        const pool = isAlreadyMapped ? data : data.map(t => (Array.isArray(t) ? t : (typeof mapTripToArray === 'function' ? mapTripToArray(t) : t)));
                        const keepIds = new Set();
                        pool.forEach(trip => {
                            const tDate = (trip[1] || '').toString().split('T')[0];
                            const selfIn = tDate && (!dateFrom || tDate >= dateFrom) && (!dateTo || tDate <= dateTo);
                            if (selfIn) keepIds.add(trip[0]);
                        });
                        if (typeof window.getMoveFamily === 'function') {
                            const poolFamIndex = (typeof window.buildMoveFamilyIndex === 'function')
                                ? window.buildMoveFamilyIndex(pool) : null;
                            pool.forEach(trip => {
                                const fam = window.getMoveFamily(trip[0], pool, poolFamIndex);
                                const anyIn = (fam.moves || []).some(m => {
                                    const d = (m[1] || '').toString().split('T')[0];
                                    return d && (!dateFrom || d >= dateFrom) && (!dateTo || d <= dateTo);
                                });
                                if (anyIn) (fam.moves || []).forEach(m => keepIds.add(m[0]));
                            });
                        }
                        data = pool.filter(trip => keepIds.has(trip[0]));
                        isAlreadyMapped = true;
                    }
                } else {
                    // strict: a failed query throws (we keep the rows already on screen and show
                    // an error) instead of silently returning [] and blanking the table.
                    if (dateFrom || dateTo) {
                        abortCalendarFetch();
                        calendarFetchAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
                        data = await getAllTrips(dateFrom, dateTo, {
                            strict: true,
                            signal: calendarFetchAbort ? calendarFetchAbort.signal : undefined
                        });
                    } else {
                        data = await getTrips({ strict: true, fresh: !!force });
                    }

                    // If the user changed the dates while this request was running, this
                    // answer is for an outdated range: drop it and load the new range.
                    const nowInputs = readCalendarDateInputs();
                    if (nowInputs.from !== dateFrom || nowInputs.to !== dateTo) {
                        queuedReload = true;
                        return; // finally{} below releases the lock and re-runs
                    }

                    // Update queried filters on successful fetch
                    lastDateFrom = dateFrom;
                    lastDateTo = dateTo;

                    // Remember each row's version (needs trips.updated_at; harmless if absent)
                    (data || []).forEach(t => {
                        if (t && t.trip_id && t.updated_at) window._tripVersions.set(t.trip_id, t.updated_at);
                    });
                }

                // Receivables must be ready before rows are painted (AR lock icons, etc.)
                if (receivablesPromise) { await receivablesPromise; receivablesPromise = null; }

                // Activity logs (not fetched for performance - kept empty)
                let activityLogs = [];

                // --- Priority Sorting: TODAY first, then recent dates ---
                const todayStr = (typeof window.localCalendarToday === 'function')
                    ? window.localCalendarToday()
                    : new Date().toISOString().split('T')[0];
                data.sort((a, b) => {
                    const dateA = Array.isArray(a) ? a[1] : (a.date || '');
                    const dateB = Array.isArray(b) ? b[1] : (b.date || '');
                    const isTodayA = (dateA === todayStr);
                    const isTodayB = (dateB === todayStr);
                    if (isTodayA && !isTodayB) return -1;
                    if (!isTodayA && isTodayB) return 1;
                    return dateB.localeCompare(dateA);
                });

                let renderedTrips = isAlreadyMapped ? data : data.map(mapTripToArray);
                renderedTrips = renderedTrips.filter(t => {
                    const smode = (t[26] || '').toString().toUpperCase();
                    return smode !== 'RENTAL INVOICE' && smode !== 'YARD INVOICE';
                });

                if ((dateFrom || dateTo) && typeof window.ensureLinkedMovesLoaded === 'function') {
                    renderedTrips = await window.ensureLinkedMovesLoaded(renderedTrips);

                    // Dates changed while linked moves were loading? Skip painting this outdated range.
                    const afterLinked = readCalendarDateInputs();
                    if (afterLinked.from !== dateFrom || afterLinked.to !== dateTo) {
                        queuedReload = true;
                        return;
                    }
                }

                // Clear and rebuild table. The previous rows stay on screen until the new ones are ready.
                logisticsBody.innerHTML = '';

                // Update currentTrips unconditionally so applyAdvancedFilters can read the rows
                window.currentTrips = renderedTrips;

                // Cache complete list on unfiltered query (initial load)
                if (!dateFrom && !dateTo && !preloadedData) {
                    window.allTripsUnfiltered = renderedTrips;
                } else if (!window.allTripsUnfiltered || window.allTripsUnfiltered.length === 0) {
                    window.allTripsUnfiltered = renderedTrips;
                }

                // --- POPULATE FILTER DROPDOWNS (City, Size, Customer, Driver, Company) ---
                if (window.populateFilterPickers) window.populateFilterPickers();
                if (window.populateYardServicesDatalist) window.populateYardServicesDatalist();

                // --- CALC SYNC: Recalculate based on ALL Trips loaded ---
                if (window.renderDriverLog) window.renderDriverLog();
                
                // --- TOP SCROLLBAR SYNC ---
                setTimeout(syncTopScroll, 100); 

                // --- DUPLICATE CONTAINER DETECTION ---
                const containerCounts = {};
                renderedTrips.forEach(rt => {
                    if (window.isFollowOnTrip && window.isFollowOnTrip(rt)) return;
                    const cNum = (rt[3] || '').toString().trim().toUpperCase();
                    if (cNum && cNum !== '---' && cNum !== 'TBA') {
                        containerCounts[cNum] = (containerCounts[cNum] || 0) + 1;
                    }
                });

                // PERF FIX: Use DocumentFragment to batch all DOM insertions into a single reflow
                // instead of one reflow per row (200 rows = 1 reflow vs 200 reflows).
                const tableFragment = document.createDocumentFragment();
                // Pre-compute current time once outside the loop (avoids 200+ Date object allocations)
                const now = new Date();
                // Family lookup built once (was a full scan of the list for every row)
                const renderFamIndex = (typeof window.buildMoveFamilyIndex === 'function')
                    ? window.buildMoveFamilyIndex(renderedTrips) : null;

                renderedTrips.forEach((rowData, idx) => {
                    try {
                        if (window.isFollowOnTrip && window.isFollowOnTrip(rowData)) return;

                        const moveFam = (typeof window.getMoveFamily === 'function')
                            ? window.getMoveFamily(rowData[0], renderedTrips, renderFamIndex)
                            : { parentId: rowData[0], moves: [rowData] };
                        const familyMoves = (moveFam.moves && moveFam.moves.length) ? moveFam.moves : [rowData];
                        const familyParentId = moveFam.parentId || rowData[0];
                        const pendingMoves = familyMoves.filter(m => {
                            const st = (m[41] || '').toUpperCase();
                            return st !== 'COMPLETE' && st !== 'PAID';
                        });
                        const selectedId = editingTripDbId || (window.selectedTripIds && window.selectedTripIds[0]);
                        const selectedMove = selectedId
                            ? familyMoves.find(m => m[0] === selectedId)
                            : null;
                        let viewMove = selectedMove
                            || ((familyMoves.length > 1 && typeof window.pickCalendarFocusMove === 'function')
                                ? window.pickCalendarFocusMove(familyMoves, { today: todayStr, dateFrom, dateTo })
                                : null)
                            || rowData;
                        const displayRow = familyMoves.length > 1 ? Object.assign([], rowData) : rowData;
                        if (familyMoves.length > 1) {
                            displayRow[1] = viewMove[1];
                            displayRow[7] = viewMove[7];
                            displayRow[8] = viewMove[8];
                            displayRow[9] = viewMove[9];
                            displayRow[10] = viewMove[10];
                            displayRow[16] = viewMove[16];
                            displayRow[17] = viewMove[17];
                            displayRow[18] = viewMove[18];
                            displayRow[24] = viewMove[24];
                            displayRow[92] = viewMove[92] || rowData[92];
                        }

                        const tr = document.createElement('tr');
                        
                        const creatorLabel = calendarPersonLabel(rowData[60]);
                        const lastEditor = calendarPersonLabel(rowData[95]);
                        const sameName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
                        let logNames = [];
                        try {
                            const log = typeof rowData[96] === 'string' ? JSON.parse(rowData[96] || '[]') : (rowData[96] || []);
                            if (Array.isArray(log)) {
                                logNames = [...new Set(log.map(e => calendarPersonLabel(e.name || e.email)).filter(Boolean))];
                            }
                        } catch (e) { logNames = []; }
                        // Creator is shown once as "Created by"; everyone else who saved the order is an editor.
                        const others = logNames.filter(n => !sameName(n, lastEditor) && !sameName(n, creatorLabel));
                        const onlyCreation = lastEditor && sameName(lastEditor, creatorLabel) && logNames.length <= 1;
                        const tip = [];
                        if (creatorLabel) tip.push('Created by: ' + creatorLabel);
                        if (lastEditor && !onlyCreation) tip.push('Last edit: ' + lastEditor);
                        if (others.length) tip.push('Also edited by: ' + others.join(', '));
                        if (tip.length) tr.title = tip.join('\n');
                        
                        const isTodayEntry = (displayRow[1] === todayStr);
                        const mode = rowData[26];
                        const stYard = rowData[30];
                        const stRate = rowData[32];
                        const stSales = rowData[33];
                        const stAmount = rowData[34];
                        const nextDueVal = rowData[29];
                        const email = rowData[36];

                        tr.dataset.tripid = rowData[0];
                        tr.dataset.styard = stYard || 'PEND';
                        tr.dataset.strent = rowData[31] || 'PEND';
                        tr.dataset.strate = stRate || 'PEND';
                        tr.dataset.stsales = stSales || 'PEND';
                        tr.dataset.stamount = stAmount || 'PEND';
                        const famHasComplete = familyMoves.some(m => {
                            const st = (m[41] || '').toUpperCase();
                            return st === 'COMPLETE' || st === 'PAID' || st === 'DELIVERED';
                        });
                        tr.dataset.status = pendingMoves.length
                            ? 'PENDING_PAYMENT'
                            : (rowData[41] || 'PENDING_PAYMENT');
                        tr.dataset.statusPending = pendingMoves.length ? 'YES' : 'NO';
                        tr.dataset.statusComplete = famHasComplete ? 'YES' : 'NO';
                        tr.dataset.drivers = familyMoves.map(m => (m[17] || '').toString().trim()).filter(Boolean).join('|');
                        if (typeof window.stampCalendarFamilyFinance === 'function') {
                            window.stampCalendarFamilyFinance(tr, familyMoves);
                        }
                        tr.dataset.pickups = familyMoves.map(m => (m[7] || '').toString().trim()).filter(Boolean).join('|');
                        tr.dataset.deliveries = familyMoves.map(m => (m[8] || '').toString().trim()).filter(Boolean).join('|');
                        tr.dataset.moveDates = familyMoves.map(m => (m[1] || '').toString().split('T')[0]).filter(Boolean).join('|');
                        tr.dataset.seller = tripCreatorEmail(rowData);
                        tr.dataset.invoiceSent = rowData[57] || 'NO';
                        // Service type flags for filtering
                        tr.dataset.flagYard = (rowData[12] === 'YES' || (typeof rowData[12] === 'string' && rowData[12].startsWith('['))) ? 'YES' : 'NO';
                        tr.dataset.flagTransport = (rowData[42] === 'YES') ? 'YES' : 'NO';
                        tr.dataset.flagSales = (rowData[43] === 'YES') ? 'YES' : 'NO';
                        tr.dataset.flagToYard = !!rowData[62] ? 'YES' : 'NO';
                        
                        let isRentalFlag = (rowData[26] === 'RENT');
                        if (!isRentalFlag && window.currentRentals) {
                            const searchOrder = (rowData[5] || rowData[4] || '').trim().toLowerCase();
                            const searchCont = (rowData[3] || '').trim().toLowerCase();
                            if (searchCont && searchCont !== '---') {
                                isRentalFlag = window.currentRentals.some(r => {
                                    const rCont = (r.container_no || '').trim().toLowerCase();
                                    if (rCont !== searchCont) return false;
                                    
                                    const rOrder = (r.order_number || r.release_no || '').trim().toLowerCase();
                                    if (rOrder === searchOrder) return true;
                                    
                                    if (searchOrder.startsWith('ord-') && (rOrder === '' || rOrder === '---')) return true;
                                    
                                    return false;
                                });
                            }
                        }
                        tr.dataset.flagRent = isRentalFlag ? 'YES' : 'NO';
                        
                        tr.dataset.fromCall = (rowData[58] === 'FORM_CALL') ? 'YES' : 'NO';

                        // Priority Highlight for Today
                        if (isTodayEntry) {
                            const grade = window.normalizeUsedGrade
                                ? window.normalizeUsedGrade(displayRow[45], displayRow[91])
                                : String(displayRow[91] || '').trim().toUpperCase();
                            if (grade === 'CW') {
                                tr.style.backgroundColor = '#fdba74';
                                tr.style.border = '2px solid #c2410c';
                            } else {
                                tr.style.backgroundColor = '#fefce8';
                                tr.style.border = '2px solid #f59e0b';
                            }
                        }

                        // Past Due (Pending) Highlight
                        const pastDueMove = pendingMoves.find(m => m[1] && m[1] < todayStr);
                        if (pastDueMove || ((tr.dataset.status === 'PENDING_PAYMENT') && (viewMove[1] < todayStr))) {
                            tr.style.backgroundColor = '#fee2e2'; // Light Red
                            tr.style.border = '2px solid #ef4444'; // Red Border
                        }

                        const startedMove = familyMoves.find(m => m && m[85]);
                        if (startedMove) {
                            tr.style.backgroundColor = '#ffedd5';
                            tr.style.border = '2px solid #ea580c';
                            tr.dataset.driverStarted = 'YES';
                        }

                        // Numerical values to handle $0.00 entries in filters
                        tr.dataset.yardval = parseFloat(String(rowData[13]).replace(/[$,]/g, '')) || 0;
                        tr.dataset.ppdval = parseFloat(String(rowData[14]).replace(/[$,]/g, '')) || 0;
                        if (tr.dataset.rateval == null || tr.dataset.rateval === '') {
                            tr.dataset.rateval = familyMoves.reduce((s, m) => s + (parseFloat(String(m[18]).replace(/[$,]/g, '')) || 0), 0);
                        }
                        tr.dataset.flagTransport = familyMoves.some(m => m[42] === 'YES') ? 'YES' : (rowData[42] === 'YES' ? 'YES' : 'NO');
                        tr.dataset.salesval = parseFloat(String(rowData[20]).replace(/[$,]/g, '')) || 0;
                        tr.dataset.amountval = parseFloat(String(rowData[22]).replace(/[$,]/g, '')) || 0;
                        tr.dataset.rentval = parseFloat(String(rowData[27]).replace(/[$,]/g, '')) || 0;
                        tr.dataset.qtyval = parseInt(rowData[53]) || 1;

                        // Display helper
                        const fmtDate = (ds) => window.formatDateMMDDYYYY(ds);

                        // Display columns
                        const displayNote = (window.stripMoveTag ? window.stripMoveTag(rowData[25]) : rowData[25]) || '';
                        const displayData = [
                            fmtDate(displayRow[1]),  // 0: Date (MM/DD/YYYY)
                            rowData[2],           // 1: Size
                            rowData[3],           // 2: N. Cont
                            (rowData[65] && rowData[65] !== '---') ? rowData[65] : '', // 3: Booking Number
                            rowData[4],           // 4: Release #
                            rowData[5],           // 5: Order
                            rowData[6],           // 6: City
                            displayRow[7],        // 7: Pick Up Address
                            displayRow[8],        // 8: Delivery Place
                            displayRow[9],        // 9: Doors Direction
                            displayRow[10],       // 10: Miles
                            rowData[11],          // 11: Customer
                            (parseFloat(String(rowData[13]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 12: Yard Rate
                            (parseFloat(String(displayRow[18]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 13: Transport
                            (parseFloat(String(rowData[20]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 14: Sales Price
                            (parseFloat(String(rowData[14]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 15: Storage (Price per Day)
                            parseFloat(String(rowData[27]).replace(/[$,]/g, '')) || 0, // 16: Rent (Monthly Rate)
                            fmtDate(rowData[15]), // 17: Date Out (MM/DD/YYYY)
                            displayRow[16],       // 18: Company
                            displayRow[17],       // 19: Driver
                            rowData[23],          // 20: Phone #
                            (parseFloat(String(displayRow[24]).replace(/[$,]/g, '')) || 0) * (parseInt(rowData[53]) || 1), // 21: Paid Driver
                            displayNote,          // 22: Note
                            tripEmployeeDisplay(rowData), // 23: Employee (creator)
                            email                 // 24: Email
                        ];

                        displayData.forEach((text, i) => {
                            const td = document.createElement('td');
                            
                            // Truncate long text columns
                            if ([22].includes(i)) {
                                td.classList.add('truncate-cell');
                                td.title = text || '';
                            }

                            // Money formatting for specific columns
                            if ([12, 13, 14, 15, 16, 21].includes(i)) {
                                const val = parseFloat(text) || 0;
                                td.textContent = `$${val.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
                                td.style.fontWeight = 'bold';
                                if (i === 12) { // Yard Rate
                                    const isClear = (stYard === 'PAID' || val <= 0.01);
                                    const isCash = !!rowData[46];
                                    const iconClass = isCash ? 'fas fa-money-bill-wave' : 'fas fa-university';
                                    const iconColor = isCash ? '#059669' : '#3b82f6';
                                    td.innerHTML = `<i class="${iconClass}" style="color: ${iconColor}; margin-right: 6px;" title="${isCash ? 'CASH' : 'ONLINE/BANK'}"></i>$${val.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
                                    td.style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                                    td.style.color = isClear ? '#166534' : '#991b1b';
                                } else if (i === 13) { // Transport (Driver Pay)
                                    const isClear = (stRate === 'PAID' || val <= 0.01);
                                    const transProg = window.getTransportSplitProgress ? window.getTransportSplitProgress(rowData) : null;
                                    const isPartial = !isClear && transProg && transProg.isSplit && transProg.received > 0.009;
                                    const isCash = !!rowData[47];
                                    const iconClass = isCash ? 'fas fa-money-bill-wave' : 'fas fa-university';
                                    const iconColor = isCash ? '#059669' : '#3b82f6';
                                    td.innerHTML = `<i class="${iconClass}" style="color: ${iconColor}; margin-right: 6px;" title="${isCash ? 'CASH' : 'ONLINE/BANK'}"></i>$${val.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
                                    td.style.backgroundColor = isClear ? '#dcfce7' : (isPartial ? '#ffedd5' : '#fee2e2');
                                    td.style.color = isClear ? '#166534' : (isPartial ? '#9a3412' : '#991b1b');
                                    if (isPartial) td.title = 'Partial: $' + transProg.received.toFixed(2) + ' received, $' + transProg.due.toFixed(2) + ' due';
                                } else if (i === 14) { // Sales
                                    const isClear = (stSales === 'PAID' || val <= 0.01);
                                    const isCash = !!rowData[48];
                                    const iconClass = isCash ? 'fas fa-money-bill-wave' : 'fas fa-university';
                                    const iconColor = isCash ? '#059669' : '#3b82f6';
                                    td.innerHTML = `<i class="${iconClass}" style="color: ${iconColor}; margin-right: 6px;" title="${isCash ? 'CASH' : 'ONLINE/BANK'}"></i>$${val.toLocaleString('en-US', { minimumFractionDigits: 2 })}`;
                                    td.style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                                    td.style.color = isClear ? '#166534' : '#991b1b';
                                } else if (i === 15) { // Storage (Price per Day)
                                    const isClear = (rowData[31] === 'PAID' || val <= 0.01);
                                    td.style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                                    td.style.color = isClear ? '#166534' : '#991b1b';
                                } else if (i === 16) { // Rent
                                    const isClear = (rowData[31] === 'PAID' || val <= 0.01);
                                    td.style.backgroundColor = isClear ? '#dcfce7' : '#fee2e2';
                                    td.style.color = isClear ? '#166534' : '#991b1b';
                                }
                            } else {
                                td.textContent = text;
                            }

                            if (i === 0 && typeof window.calendarDateCellHtml === 'function') {
                                td.innerHTML = window.calendarDateCellHtml(text, viewMove || displayRow || rowData);
                            }

                            if (i === 5) {
                                const startedForOrder = familyMoves.find(m => m && m[85] && (
                                    (m[5] || '') === (rowData[5] || '') || m[0] === rowData[0]
                                )) || startedMove;
                                const paySrc = startedForOrder || rowData;
                                const payChip = (typeof window.stopPayChip === 'function')
                                    ? window.stopPayChip(paySrc)
                                    : { html: '' };
                                let orderHtml = (typeof window.calendarArOrderCellHtml === 'function' && rowData[0])
                                    ? window.calendarArOrderCellHtml(text, rowData[0], rowData)
                                    : (text || '');
                                if (startedForOrder && text) {
                                    const badge = (typeof window.driverStartBadgeHtml === 'function')
                                        ? window.driverStartBadgeHtml(startedForOrder, false)
                                        : ' <span style="background:#ea580c;color:#fff;padding:2px 6px;border-radius:999px;font-size:0.65rem;font-weight:800;">DOING NOW</span>';
                                    orderHtml += ' ' + badge;
                                    td.title = 'Driver started this trip' + (startedForOrder[85] ? (' at ' + new Date(startedForOrder[85]).toLocaleString()) : '');
                                }
                                if (payChip.html) orderHtml += ' ' + payChip.html;
                                if (orderHtml) td.innerHTML = orderHtml;
                            }

                            // --- DUPLICATE CONTAINER WARNING UI ---
                            if (i === 2) { // Index 2 is N. Cont
                                const cNum = (text || '').toString().trim().toUpperCase();
                                if (cNum && cNum !== '---' && cNum !== 'TBA' && containerCounts[cNum] > 1) {
                                    td.innerHTML = `<i class="fas fa-exclamation-triangle" style="color: #ea580c; margin-right: 6px;"></i><span style="font-weight: bold;">${text}</span>`;
                                    td.style.backgroundColor = '#ffedd5'; // Light Orange/Amber
                                    td.style.color = '#9a3412';
                                    td.title = 'ATENCIÓN: Este número de contenedor está repetido en la vista actual.';
                                }
                            }

                            if (i === 19) {
                                const stopTrip = viewMove || displayRow || rowData;
                                td.innerHTML = (typeof window.calendarDriverCellHtml === 'function')
                                    ? window.calendarDriverCellHtml(stopTrip, familyMoves, familyParentId)
                                    : (text || '---');
                                if (familyMoves.length > 1) {
                                    td.style.whiteSpace = 'normal';
                                    td.style.lineHeight = '1.45';
                                }
                            }

                            // Highlight Employee (Seller) column specifically (now index 23)
                            if (i === 23) {
                                td.style.fontWeight = 'bold';
                                td.style.color = '#1e40af'; // Blue
                            }

                            // Custom styling for Driver Cell (Seen Indicator) — displayData[19]
                            if (i === 19) { 
                                if (text && text !== '---') {
                                    // Ultra-robust cleaning function for names
                                    // Ultra-robust cleaning function (handles accents/diacritics)
                                    const clean = (s) => (s || '').toString()
                                        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Remove accents
                                        .replace(/[^A-Z0-9]/gi, '')
                                        .toUpperCase();
                                    const driverNameClean = clean(text);
                                    
                                    // OFFICIAL APP DRIVERS LIST (White-list)
                                    // Each sub-array is a group of identifiers (Name Variations and Email Prefixes)
                                    const DRIVER_GROUPS = [
                                        ["MILAYMIRANDA", "MILAYMIRANDA84"],
                                        ["ROBERTCORTEZ", "ROBERTCORTES", "CORTES410"],
                                        ["JORGEARAMIREZ", "JORGEANDYRAMIREZ", "JORGITO110488"],
                                        ["JOSE", "JOSEVARGAS", "JOSEEVARGAS", "3JYVARGASLLC"],
                                        ["LUISGARRIDO", "GARRIDOTRANSPORT1973"],
                                        ["ANTONIORAMON", "ANTONIORAMONCUBA", "RAMONCUBA88"],
                                        ["GREGORYCUTINO", "GRIGORY2013"],
            ["TRAVISJOSEY", "TJIZZLE88"]
                                    ];
                                    
                                    const APP_DRIVERS = DRIVER_GROUPS.flat();
                                    

                                    const isRegistered = APP_DRIVERS.includes(driverNameClean);

                                    if (isRegistered) {
                                        // Robust date normalization to YYYYMMDD
                                        const toYYYYMMDD = (d) => {
                                            if (!d) return '';
                                            const s = d.toString().trim();
                                            if (s.includes('-')) return s.split('T')[0].replace(/-/g, '');
                                            if (s.includes('/')) {
                                                const p = s.split('/');
                                                if (p[0].length === 4) return p.join('');
                                                return p[2] + p[0].padStart(2, '0') + p[1].padStart(2, '0');
                                            }
                                            return s.replace(/[^0-9]/g, '');
                                        };
                                        const orderDate = toYYYYMMDD(rowData[1]);

                                        // Find equivalence group for the current driver in the table
                                        const myGroup = DRIVER_GROUPS.find(g => g.includes(driverNameClean)) || [driverNameClean];

                                        // Find ALL logs for this driver, sorted by latest first
                                        const driverLogs = activityLogs.filter(log => {
                                            const logDriverClean = log.driver_name ? clean(log.driver_name) : '';
                                            const logEmailClean = clean((log.user_email || '').split('@')[0]);
                                            return (driverNameClean !== '' && (myGroup.includes(logDriverClean) || myGroup.includes(logEmailClean)));
                                        });

                                        // DEFAULT ICON STATE (Gray / Unread)
                                        let iconColor = '#94a3b8';
                                        let iconOpacity = '0.4';
                                        let tooltip = 'Not seen by driver yet';

                                        if (driverLogs.length > 0) {
                                            // PRECISE MATCH: for VIEW_TRIP_DETAILS logs,
                                            // require the specific tripId to be in the details field.
                                            // This prevents false-blue when driver viewed a DIFFERENT
                                            // order on the same date.
                                            const tripId = rowData[0];
                                            const exactMatch = driverLogs.find(log => {
                                                if (toYYYYMMDD(log.view_date) !== orderDate) return false;
                                                if (log.action_type === 'VIEW_TRIP_DETAILS') {
                                                    return !!(log.details && log.details.includes(tripId));
                                                }
                                                return true; // other action types: date match is enough
                                            });
                                            const latestLog = driverLogs[0];
                                            const lastSeenStr = new Date(latestLog.created_at).toLocaleString();
                                            
                                            if (exactMatch) {
                                                iconColor = '#3b82f6'; // Seen (Blue)
                                                iconOpacity = '1';
                                                tooltip = `Seen by driver on: ${new Date(exactMatch.created_at).toLocaleString()}`;
                                            } else {
                                                tooltip = `Last driver activity: ${lastSeenStr}`;
                                            }
                                        }
                                        
                                        td.innerHTML = (td.innerHTML || text) + ` <i class="fas fa-check-double" style="color: ${iconColor}; opacity: ${iconOpacity}; margin-left: 5px; cursor: help;" title="${tooltip}"></i>`;
                                    }
                                }
                            }
                            
                            tr.appendChild(td);
                        });

                        // Action Column: Delete button
                        const actionTd = document.createElement('td');
                        const delBtn = document.createElement('button');
                        delBtn.innerHTML = '<i class="fas fa-trash"></i>';
                        delBtn.className = 'btn-cancel';
                        delBtn.style.padding = '4px 8px';
                        delBtn.onclick = async (e) => {
                            e.stopPropagation();
                            const role = (window.currentUserRole || '').toLowerCase().trim();
                            if (role !== 'admin') {
                                alert("Only administrators can delete records.");
                                return;
                            }
                            await window.confirmAndDeleteOrder(rowData, false);
                        };
                        if ((window.currentUserRole || '').toLowerCase().trim() === 'admin') {
                            actionTd.appendChild(delBtn);
                        }
                        tr.appendChild(actionTd);

                        tr.style.cursor = 'pointer';
                        tr.onclick = (e) => {
                            const familyIds = familyMoves.map(m => m[0]);
                            const companyFilter = (document.getElementById('f-company')?.value || '').trim();
                            const companyMove = companyFilter
                                ? familyMoves.find(m => String(m[16] || '').trim().toLowerCase() === companyFilter.toLowerCase())
                                : null;
                            const focusMove = companyMove
                                || ((familyMoves.length > 1 && typeof window.pickCalendarFocusMove === 'function')
                                    ? window.pickCalendarFocusMove(familyMoves, { today: todayStr, dateFrom, dateTo })
                                    : null);
                            const openId = (focusMove && focusMove[0]) || rowData[0];
                            const isAlreadySelected = familyIds.some(id => window.selectedTripIds.includes(id));
                            
                            if (isAlreadySelected) {
                                window.selectedTripIds = [];
                            } else {
                                window.selectedTripIds = [openId];
                            }

                            if (window.selectedTripIds.length > 0) {
                                // Find the actual index in currentTrips for editing
                                let realIdx = window.currentTrips.findIndex(t => t[0] === openId);
                                if (realIdx === -1) realIdx = window.currentTrips.findIndex(t => t[0] === rowData[0]);
                                if (realIdx === -1) realIdx = idx;
                                loadTripToEdit(realIdx);
                            } else {
                                editingIndex = null;
                                editingTripDbId = null;
                                window.editingTripDbId = null;
                                if (window.resetForm) window.resetForm();
                            }

                            // PERF FIX: O(1) highlight update instead of O(n²) querySelectorAll+findIndex.
                            // Only remove highlight from the previously highlighted row, not scan all rows.
                            if (window._lastEditingTr && window._lastEditingTr !== tr) {
                                window._lastEditingTr.classList.remove('editing-row', 'selected-row');
                            }
                            tr.classList.remove('editing-row', 'selected-row');
                            if (editingIndex !== null) {
                                tr.classList.add('editing-row');
                                window._lastEditingTr = tr;
                            } else if (window.selectedTripIds.length > 0) {
                                tr.classList.add('selected-row');
                                window._lastEditingTr = tr;
                            } else {
                                window._lastEditingTr = null;
                            }
                            if (window.toggleDeleteSelectedBtn) window.toggleDeleteSelectedBtn();
                        };
                        
                        // Check if this row is the editing row
                        const familyIdsHi = familyMoves.map(m => m[0]);
                        const editingThisFamily = familyIdsHi.includes(window.currentTrips[editingIndex]?.[0]) || familyIdsHi.includes(editingTripDbId);
                        if (editingThisFamily || familyIdsHi.some(id => window.selectedTripIds.includes(id))) {
                            tr.classList.add(editingThisFamily ? 'editing-row' : 'selected-row');
                        }

                        // OVERDUE RENT HIGHLIGHTING
                        if (mode === 'RENT' && nextDueVal !== '---' && new Date(nextDueVal + 'T00:00:00') < now) {
                            tr.style.backgroundColor = '#fff7ed';
                            tr.style.border = '2px solid #f97316';
                        }
                        tableFragment.appendChild(tr);
                    } catch (rowErr) {
                        console.error("Rendering error for row", idx, rowErr);
                    }
                });
                // Single DOM insertion: one reflow instead of one per row
                logisticsBody.appendChild(tableFragment);
                // Apply existing filters if any (for real-time persistence)
                applyAdvancedFilters();
                if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();
                if (typeof window.renderRouteStopBanner === 'function') window.renderRouteStopBanner();
                if (typeof window.clearPastDueRouteStops === 'function') window.clearPastDueRouteStops();
                if (window.loadDocTrips) window.loadDocTrips();

                // Painted OK: clear banners, mark "synced", start/refresh the change polling
                hideCalendarStatusBanner();
                if (goesToNetwork) {
                    window.markCalendarSynced();
                    if (typeof window.tripsDeltaStart === 'function') window.tripsDeltaStart(deltaPrepare);
                }
            } catch (err) {
                if (isAbortErr(err)) {
                    queuedReload = true;
                    return;
                }
                console.error("Error loading table:", err);
                // Keep whatever is on screen and tell the user (before, the table just stayed empty)
                if (goesToNetwork) {
                    lastDateFrom = null; // so the next attempt really queries again
                    lastDateTo = null;
                    showCalendarLoadError('No se pudieron cargar las órdenes (' + ((err && err.message) || 'error de conexión') + ').');
                    try { applyAdvancedFilters(); } catch (e) { /* restores the order counter from rows still on screen */ }
                }
            } finally {
                isLoadingTable = false;
                window._calendarLoading = false;
                calendarFetchAbort = null;
                setCalendarLoading(false);
                if (queuedReload) {
                    const rerunForce = queuedReloadForce;
                    const rerunPre = queuedReloadPreloaded;
                    queuedReload = false;
                    queuedReloadForce = false;
                    queuedReloadPreloaded = null;
                    setTimeout(() => loadTableData(rerunForce ? null : rerunPre, rerunForce), 0);
                } else {
                    resolveCalendarIdle();
                }
            }
        }

        // Date inputs: wait a moment after the last change so "FROM then TO" is ONE request.
        let _dateReloadTimer = null;
        window.loadTableDataDebounced = function () {
            clearTimeout(_dateReloadTimer);
            _dateReloadTimer = setTimeout(() => { loadTableData(); }, 450);
        };

        let reportShowUnpaidOnly = false;
        function togglePendingFilter() {
            reportShowUnpaidOnly = !reportShowUnpaidOnly;
            const btn = document.getElementById('btn-pending-only');
            btn.style.background = reportShowUnpaidOnly ? '#fee2e2' : '#fff';
            btn.style.borderColor = reportShowUnpaidOnly ? '#ef4444' : '#cbd5e1';
            renderDriverLog();
        }

        async function resetReportFilters() {
            const drv = document.getElementById('filter-search');
            const from = document.getElementById('filter-from');
            const to = document.getElementById('filter-to');
            const driverUi = window.isPlainDriverView && window.isPlainDriverView();

            if (driverUi) {
                const name = window.currentDriverNameRef || '';
                if (drv && name) {
                    let matched = false;
                    for (let i = 0; i < drv.options.length; i++) {
                        if ((drv.options[i].text || '').toUpperCase() === name.toUpperCase()
                            || (drv.options[i].value || '').toUpperCase() === name.toUpperCase()) {
                            drv.selectedIndex = i;
                            matched = true;
                            break;
                        }
                    }
                    if (!matched) drv.value = name;
                }
                const range = window.getDriverAutoWeekRange ? window.getDriverAutoWeekRange(name) : null;
                if (from) from.value = range ? range.from : '';
                if (to) to.value = range ? range.to : '';
            } else {
                if (drv) drv.value = '';
                if (from) from.value = '';
                if (to) to.value = '';
            }

            if (typeof reportShowUnpaidOnly !== 'undefined') {
                reportShowUnpaidOnly = false;
                const btn = document.getElementById('btn-pending-only');
                if (btn) {
                    btn.style.background = '#fff';
                    btn.style.borderColor = '#cbd5e1';
                }
            }

            if (window.syncDriverNames) window.syncDriverNames();
            if (window.fetchTripsForDriverReport) await window.fetchTripsForDriverReport();
            if (window.renderDriverLog) window.renderDriverLog();
            if (window.fetchHistory) window.fetchHistory();
            if (driverUi && window.updateDriverWeekSummary) window.updateDriverWeekSummary();
        }

        async function markTripAsPaid(tripId) {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                alert("Students cannot modify settlement status.");
                return;
            }
            const tripIdx = currentTrips.findIndex(r => r[0] === tripId);
            if (tripIdx !== -1) {
                // Toggle status (Index 42)
                const newStatus = (currentTrips[tripIdx][42] === 'PAID') ? 'PENDING' : 'PAID';

                try {
                    await updateTrip(tripId, { payout_status: newStatus });
                    currentTrips[tripIdx][42] = newStatus;
                    await loadTableData(currentTrips); // Sync locally without DB reload
                    renderDriverLog();
                } catch (e) {
                    console.error("Payout toggle failed:", e);
                    alert("Failed to update payout status in database.");
                }
            }
        }

        async function settleDriverGroup(driverName) {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                alert("Students cannot modify settlement status.");
                return;
            }
            if (!confirm(`Are you sure you want to mark ALL pending trips for ${driverName} as PAID?`)) return;

            const toUpdate = currentTrips.filter(r => (r[16] || 'UNASSIGNED') === driverName && r[42] !== 'PAID');

            try {
                // Bulk update logic: Sequential for safety or Promise.all
                const promises = toUpdate.map(r => updateTrip(r[0], { payout_status: 'PAID' }));
                await Promise.all(promises);

                // Update local cache
                toUpdate.forEach(r => {
                    const idx = currentTrips.findIndex(x => x[0] === r[0]);
                    if (idx !== -1) currentTrips[idx][42] = 'PAID';
                });

                await loadTableData(currentTrips);
                renderDriverLog();
                alert(`Settled ${toUpdate.length} trips for ${driverName}`);
            } catch (e) {
                console.error("Group settlement failed:", e);
                alert("Some trips failed to update. Check console.");
            }
        }

        async function revertDriverGroup(driverName) {
            const role = (window.currentUserRole || '').toLowerCase().trim();
            if (role === 'student') {
                alert("Students cannot modify settlement status.");
                return;
            }
            if (!confirm(`Do you want to REVERT all trips for ${driverName} back to PENDING?`)) return;

            const toUpdate = currentTrips.filter(r => (r[16] || 'UNASSIGNED') === driverName && r[42] === 'PAID');

            try {
                const promises = toUpdate.map(r => updateTrip(r[0], { payout_status: 'PENDING' }));
                await Promise.all(promises);

                // Update local cache
                toUpdate.forEach(r => {
                    const idx = currentTrips.findIndex(x => x[0] === r[0]);
                    if (idx !== -1) currentTrips[idx][42] = 'PENDING';
                });

                await loadTableData(currentTrips);
                renderDriverLog();
                alert(`Reverted ${toUpdate.length} trips to pending.`);
            } catch (e) {
                console.error("Group revert failed:", e);
            }
        }

        function toggleSizeMode(forceMode) {
            const sel = document.getElementById('in-size-sel');
            const man = document.getElementById('in-size');
            const icon = document.getElementById('toggle-icon-size');

            let isManual = man.style.display !== 'none';
            if (forceMode === 'manual') isManual = false;
            if (forceMode === 'list') isManual = true;

            if (isManual) {
                man.style.display = 'none';
                sel.style.display = 'block';
                icon.className = 'fas fa-edit';
                man.value = '';
            } else {
                sel.style.display = 'none';
                man.style.display = 'block';
                icon.className = 'fas fa-list';
                sel.selectedIndex = 0;
            }
        }
        window.toggleSizeMode = toggleSizeMode;

        // =============================================================
        // REAL-TIME ACTIVITY SYNC  (3 layered mechanisms for reliability)
        // =============================================================
        // refreshReadReceiptIcons() re-fetches activity_logs from Supabase
        // and updates ONLY the double-check icon cells in-place (no table flicker).

        const _SYNC_DRIVER_GROUPS = [
            ["MILAYMIRANDA", "MILAYMIRANDA84"],
            ["ROBERTCORTEZ", "ROBERTCORTES", "CORTES410"],
            ["JORGEARAMIREZ", "JORGEANDYRAMIREZ", "JORGITO110488"],
            ["JOSE", "JOSEVARGAS", "JOSEEVARGAS", "3JYVARGASLLC"],
            ["LUISGARRIDO", "GARRIDOTRANSPORT1973"],
            ["ANTONIORAMON", "ANTONIORAMONCUBA", "RAMONCUBA88"],
            ["GREGORYCUTINO", "GRIGORY2013"],
            ["TRAVISJOSEY", "TJIZZLE88"]
        ];

        async function refreshReadReceiptIcons() {
            if (!db || !currentTrips || currentTrips.length === 0) return;
            try {
                const { data: logs, error } = await db.from('activity_logs')
                    .select('created_at, driver_name, user_email, view_date, action_type, details') // Select specific columns
                    .order('created_at', { ascending: false })
                    .limit(100); // Reduced from 500 to 100 for better DB performance
                if (error || !logs) return;

                const clean = (s) => (s || '').toString()
                    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                    .replace(/[^A-Z0-9]/gi, '').toUpperCase();

                const toYYYYMMDD = (d) => {
                    if (!d) return '';
                    const s = d.toString().trim();
                    if (s.includes('-')) return s.split('T')[0].replace(/-/g, '');
                    if (s.includes('/')) {
                        const p = s.split('/');
                        if (p[0].length === 4) return p.join('');
                        return p[2] + p[0].padStart(2, '0') + p[1].padStart(2, '0');
                    }
                    return s.replace(/[^0-9]/g, '');
                };

                const rows = document.querySelectorAll('#table-body tr');
                rows.forEach((tr, idx) => {
                    const rowData = currentTrips[idx];
                    if (!rowData) return;
                    const driverText = rowData[17] || '';
                    if (!driverText || driverText === '---') return;

                    const driverNameClean = clean(driverText);
                    const myGroup = _SYNC_DRIVER_GROUPS.find(g => g.includes(driverNameClean));
                    if (!myGroup) return;

                    const orderDate = toYYYYMMDD(rowData[1]);
                    const tds = tr.querySelectorAll('td');
                    const driverTd = tds[19]; // displayData[19] = Driver column
                    if (!driverTd) return;

                    const driverLogs = logs.filter(log => {
                        const logDriverClean = clean(log.driver_name || '');
                        const logEmailClean = clean((log.user_email || '').split('@')[0]);
                        return myGroup.includes(logDriverClean) || myGroup.includes(logEmailClean);
                    });

                    let iconColor = '#94a3b8';
                    let iconOpacity = '0.4';
                    let tooltip = 'Not seen by driver yet';

                    if (driverLogs.length > 0) {
                        // PRECISE MATCH: require specific tripId in details for VIEW_TRIP_DETAILS logs
                        const tripId = rowData[0];
                        const exactMatch = driverLogs.find(log => {
                            if (toYYYYMMDD(log.view_date) !== orderDate) return false;
                            if (log.action_type === 'VIEW_TRIP_DETAILS') {
                                return !!(log.details && log.details.includes(tripId));
                            }
                            return true;
                        });
                        if (exactMatch) {
                            iconColor = '#3b82f6';
                            iconOpacity = '1';
                            tooltip = 'Seen by driver on: ' + new Date(exactMatch.created_at).toLocaleString();
                        } else {
                            tooltip = 'Last driver activity: ' + new Date(driverLogs[0].created_at).toLocaleString();
                        }
                    }

                    const icon = driverTd.querySelector('.fa-check-double');
                    if (icon) {
                        icon.style.color = iconColor;
                        icon.style.opacity = iconOpacity;
                        icon.title = tooltip;
                    }
                });
                console.log('refreshReadReceiptIcons: icons updated from', logs.length, 'logs.');
            } catch (e) {
                console.error('refreshReadReceiptIcons error:', e);
            }
        }
        window.refreshReadReceiptIcons = refreshReadReceiptIcons;
        
        // TARGETED UI UPDATE: Updates a single row's icon based on a new log payload
        function updateIconFromLog(log) {
            if (!currentTrips || currentTrips.length === 0 || !log) return;
            const clean = (s) => (s || '').toString()
                .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                .replace(/[^A-Z0-9]/gi, '').toUpperCase();
            const toYYYYMMDD = (d) => {
                if (!d) return '';
                const s = d.toString().trim();
                if (s.includes('-')) return s.split('T')[0].replace(/-/g, '');
                if (s.includes('/')) {
                    const p = s.split('/');
                    if (p[0].length === 4) return p.join('');
                    return p[2] + p[0].padStart(2, '0') + p[1].padStart(2, '0');
                }
                return s.replace(/[^0-9]/g, '');
            };

            const logDriverClean = clean(log.driver_name || '');
            const logEmailClean = clean((log.user_email || '').split('@')[0]);
            const logDate = toYYYYMMDD(log.view_date);

            const rows = document.querySelectorAll('#table-body tr');
            rows.forEach((tr, idx) => {
                const rowData = currentTrips[idx];
                if (!rowData) return;
                const driverText = rowData[17] || '';
                if (!driverText || driverText === '---') return;

                const driverNameClean = clean(driverText);
                const myGroup = _SYNC_DRIVER_GROUPS.find(g => g.includes(driverNameClean));
                if (!myGroup) return;

                // Check if this log belongs to this driver group
                if (!myGroup.includes(logDriverClean) && !myGroup.includes(logEmailClean)) return;

                const orderDate = toYYYYMMDD(rowData[1]);
                if (logDate !== orderDate) return;

                const tripId = rowData[0];
                let isMatch = false;
                if (log.action_type === 'VIEW_TRIP_DETAILS') {
                    isMatch = !!(log.details && log.details.includes(tripId));
                } else {
                    isMatch = true; 
                }

                if (isMatch) {
                    const tds = tr.querySelectorAll('td');
                    const driverTd = tds[19]; 
                    if (!driverTd) return;
                    const icon = driverTd.querySelector('.fa-check-double');
                    if (icon) {
                        icon.style.color = '#3b82f6';
                        icon.style.opacity = '1';
                        icon.title = 'Seen by driver on: ' + new Date(log.created_at).toLocaleString();
                    }
                }
            });
        }
        window.updateIconFromLog = updateIconFromLog;

        // --- Mechanism 1: Same-tab custom event ---
        window.addEventListener('activityLogged', (e) => {
            if (window.syncTimer) clearTimeout(window.syncTimer);
            window.syncTimer = setTimeout(() => refreshReadReceiptIcons(), 400);
        });

        // --- Mechanism 2: Supabase Realtime (instant cross-device push) ---
        (function setupRealtimeActivitySync() {
            if (!db) { setTimeout(setupRealtimeActivitySync, 2000); return; }
            if (window._activityRealtimeChannel) {
                try { db.removeChannel(window._activityRealtimeChannel); } catch(e) {}
                window._activityRealtimeChannel = null;
            }
            const channel = db
                .channel('calendar-activity-realtime-v2')
                .on('postgres_changes',
                    { event: 'INSERT', schema: 'public', table: 'activity_logs' },
                    (payload) => {
                        // TARGETED UPDATE: Instead of fetching 500 rows, we just update the specific row UI
                        if (typeof updateIconFromLog === 'function') {
                            updateIconFromLog(payload.new);
                        } else {
                            if (window.realtimeSyncTimer) clearTimeout(window.realtimeSyncTimer);
                            window.realtimeSyncTimer = setTimeout(() => refreshReadReceiptIcons(), 1000);
                        }
                    }
                )
                .subscribe((status) => {
                    if (status === 'SUBSCRIBED') {
                        console.log('Realtime ACTIVE: will detect driver views instantly.');
                    }
                });
            window._activityRealtimeChannel = channel;
        })();

        // --- Mechanism 3: Polling fallback every 25 seconds ---
        // Guarantees icons stay in sync even if Realtime has issues.
        // Only fires when the calendar table is visible on screen.
        // --- Mechanism 3: Polling fallback REMOVED for performance ---
        // (Realtime and initial load are sufficient for 8+ concurrent users)

// Calendar table uses one overflow box (H+V). Disable row hover while scrolling
// so Chromium does not flash row colors as cells pass under the cursor.
let _hScrollHoverBound = false;
let _hScrollIdleTimer = null;

function syncTopScroll() {
    const tableContainer = document.getElementById('calendar-table-container');
    if (!tableContainer || _hScrollHoverBound) return;
    _hScrollHoverBound = true;
    tableContainer.addEventListener('scroll', () => {
        tableContainer.classList.add('is-hscrolling');
        clearTimeout(_hScrollIdleTimer);
        _hScrollIdleTimer = setTimeout(() => {
            tableContainer.classList.remove('is-hscrolling');
        }, 120);
    }, { passive: true });
}

let _syncScrollResizeTimer = null;
window.addEventListener('resize', () => {
    clearTimeout(_syncScrollResizeTimer);
    _syncScrollResizeTimer = setTimeout(syncTopScroll, 150);
});
setTimeout(syncTopScroll, 1000);

// ============================================================
// NEARBY TRUCKS FINDER — Uses Google Distance Matrix API
// Scans PENDING orders across ALL dates and finds trucks with
// deliveries within 50 miles of a given zip code.
// ============================================================

window.openNearbyTrucksModal = function () {
    const modal = document.getElementById('nearby-trucks-modal');
    if (!modal) return;
    modal.style.display = 'flex';
    document.getElementById('nearby-zipcode-input').value = '';
    document.getElementById('nearby-trucks-status').style.display = 'none';
    document.getElementById('nearby-trucks-placeholder').style.display = 'block';
    document.getElementById('nearby-trucks-list').style.display = 'none';
    document.getElementById('nearby-trucks-list').innerHTML = '';
    setTimeout(() => document.getElementById('nearby-zipcode-input').focus(), 100);
};

window.closeNearbyTrucksModal = function () {
    const modal = document.getElementById('nearby-trucks-modal');
    if (modal) modal.style.display = 'none';
};

window.searchNearbyTrucks = async function () {
    const inputEl = document.getElementById('nearby-zipcode-input');
    const zipCode = (inputEl?.value || '').trim().replace(/\s+/g, '');
    if (!zipCode) { inputEl?.focus(); return; }

    // Use allTripsUnfiltered to scan ALL dates in the system
    const allTrips = window.allTripsUnfiltered || window.currentTrips || [];
    if (!allTrips || allTrips.length === 0) {
        alert('No hay ordenes en el sistema para buscar.');
        return;
    }

    // Group PENDING trips by delivery place (Delivery Place = rowData[8])
    // Skip COMPLETE and PAID orders — those trucks already made that delivery
    const tripsByDelivery = {};
    allTrips.forEach(trip => {
        const status = trip[41] || 'PENDING_PAYMENT';
        if (status === 'COMPLETE' || status === 'PAID') return;
        const delivery = (trip[8] || '').trim();
        if (!delivery || delivery === '---') return;
        if (!tripsByDelivery[delivery]) tripsByDelivery[delivery] = [];
        tripsByDelivery[delivery].push(trip);
    });

    const uniqueDeliveries = Object.keys(tripsByDelivery);
    if (uniqueDeliveries.length === 0) {
        alert('No se encontraron ordenes PENDIENTES con direcciones de entrega.');
        return;
    }

    // Show loading state
    const statusEl = document.getElementById('nearby-trucks-status');
    const statusText = document.getElementById('nearby-trucks-status-text');
    const searchBtn = document.getElementById('btn-search-nearby');
    statusEl.style.display = 'flex';
    statusText.textContent = 'Connecting to Google Maps...';
    if (searchBtn) { searchBtn.disabled = true; searchBtn.style.opacity = '0.6'; }
    document.getElementById('nearby-trucks-placeholder').style.display = 'none';
    document.getElementById('nearby-trucks-list').style.display = 'none';
    document.getElementById('nearby-trucks-list').innerHTML = '';

    try {
        // Reuse the same Google API Key already stored by the mileage calculator
        let apiKey = localStorage.getItem('google_maps_api_key') || '';
        if (!apiKey) {
            const userKey = prompt('Ingresa tu Google Maps API Key para usar esta funcion:');
            if (userKey) { localStorage.setItem('google_maps_api_key', userKey.trim()); apiKey = userKey.trim(); }
            else { throw new Error('No se proporciono una API Key.'); }
        }

        if (typeof google === 'undefined' || !google.maps) {
            statusText.textContent = 'Loading Google Maps SDK...';
            if (typeof window.loadGoogleMapsScript === 'function') {
                await window.loadGoogleMapsScript(apiKey);
            } else {
                throw new Error('Google Maps SDK no esta disponible.');
            }
        }

        const service = new google.maps.DistanceMatrixService();
        const BATCH_SIZE = 25; // Google Distance Matrix allows up to 25 destinations per request
        const RADIUS_MILES = 50;
        const origin = zipCode + ', USA';
        const matched = [];

        // Process deliveries in batches to respect Google API limits
        for (let i = 0; i < uniqueDeliveries.length; i += BATCH_SIZE) {
            const batch = uniqueDeliveries.slice(i, i + BATCH_SIZE);
            statusText.textContent = 'Calculating distances... (' + Math.min(i + BATCH_SIZE, uniqueDeliveries.length) + ' / ' + uniqueDeliveries.length + ')';

            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Google API timeout')), 20000);
                service.getDistanceMatrix({
                    origins: [origin],
                    destinations: batch,
                    travelMode: google.maps.TravelMode.DRIVING,
                    unitSystem: google.maps.UnitSystem.IMPERIAL,
                }, (response, status) => {
                    clearTimeout(timer);
                    if (status !== 'OK') { reject(new Error('Google API Error: ' + status)); return; }
                    response.rows[0].elements.forEach((el, idx) => {
                        if (el.status === 'OK') {
                            const distanceMiles = el.distance.value * 0.000621371;
                            if (distanceMiles <= RADIUS_MILES) {
                                matched.push({
                                    delivery: batch[idx],
                                    distanceMiles: distanceMiles,
                                    distanceText: el.distance.text,
                                    durationText: el.duration.text,
                                    trips: tripsByDelivery[batch[idx]]
                                });
                            }
                        }
                    });
                    resolve();
                });
            });
        }

        // Sort results from closest to farthest
        matched.sort((a, b) => a.distanceMiles - b.distanceMiles);

        // Render results
        const listEl = document.getElementById('nearby-trucks-list');
        listEl.innerHTML = '';

        if (matched.length === 0) {
            listEl.innerHTML = '<div style="text-align:center; padding:40px 20px; color:#94a3b8;">' +
                '<i class="fas fa-exclamation-circle" style="font-size:2.5rem; color:#f59e0b; margin-bottom:12px; display:block;"></i>' +
                '<p style="font-size:1rem; font-weight:700; color:#374151; margin:0 0 6px;">No pending trucks found within 50 miles</p>' +
                '<p style="font-size:0.85rem; margin:0; color:#6b7280;">No pending orders have deliveries within 50 miles of ZIP code <strong>' + zipCode + '</strong>.</p>' +
                '</div>';
        } else {
            const fmtDate = (ds) => window.formatDateMMDDYYYY ? window.formatDateMMDDYYYY(ds) : ds;

            // Summary banner
            const summaryEl = document.createElement('div');
            summaryEl.style.cssText = 'margin-bottom:16px; padding:12px 16px; background:linear-gradient(135deg,#eff6ff,#dbeafe); border-radius:10px; border:1px solid #bfdbfe; display:flex; align-items:center; gap:10px;';
            summaryEl.innerHTML = '<i class="fas fa-check-circle" style="color:#2563eb; font-size:1.2rem;"></i>' +
                '<span style="font-weight:800; color:#1e3a8a; font-size:0.95rem;">Found <strong>' + matched.length + '</strong> pending delivery location(s) within 50 miles of ZIP <strong>' + zipCode + '</strong></span>';
            listEl.appendChild(summaryEl);

            matched.forEach(function(item) {
                const card = document.createElement('div');
                card.style.cssText = 'border:1px solid #e2e8f0; border-radius:12px; margin-bottom:14px; overflow:hidden; box-shadow:0 2px 6px rgba(0,0,0,0.05);';

                // Color code by distance: green <=20mi, amber 21-35mi, red >35mi
                let badgeColor = '#10b981';
                if (item.distanceMiles > 35) badgeColor = '#ef4444';
                else if (item.distanceMiles > 20) badgeColor = '#f59e0b';

                const header = document.createElement('div');
                header.style.cssText = 'background:linear-gradient(135deg,#f8fafc,#f1f5f9); padding:12px 16px; border-bottom:1px solid #e2e8f0; display:flex; justify-content:space-between; align-items:center;';
                header.innerHTML = '<div style="display:flex; align-items:center; gap:10px; flex:1; min-width:0;">' +
                    '<i class="fas fa-map-marker-alt" style="color:#3b82f6; flex-shrink:0;"></i>' +
                    '<span style="font-weight:800; font-size:0.9rem; color:#1e293b; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + item.delivery + '</span>' +
                    '</div>' +
                    '<div style="display:flex; align-items:center; gap:10px; flex-shrink:0; margin-left:10px;">' +
                    '<span style="background:' + badgeColor + '; color:white; padding:4px 12px; border-radius:20px; font-size:0.8rem; font-weight:800; white-space:nowrap;">' +
                    '<i class="fas fa-road" style="margin-right:4px;"></i>' + item.distanceText + '</span>' +
                    '<span style="color:#64748b; font-size:0.75rem; white-space:nowrap;">~' + item.durationText + '</span>' +
                    '</div>';
                card.appendChild(header);

                const tripsContainer = document.createElement('div');
                tripsContainer.style.cssText = 'padding:10px 16px; display:flex; flex-direction:column; gap:8px;';
                item.trips.forEach(function(trip) {
                    const row = document.createElement('div');
                    row.style.cssText = 'display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:8px 10px; background:#f8fafc; border-radius:8px; border:1px solid #e2e8f0; font-size:0.8rem; cursor:pointer; transition:background 0.15s;';
                    row.title = 'Click to view map: ' + item.delivery + ' → ' + zipCode;
                    row.onmouseenter = function() { this.style.background = '#eff6ff'; this.style.borderColor = '#93c5fd'; };
                    row.onmouseleave = function() { this.style.background = '#f8fafc'; this.style.borderColor = '#e2e8f0'; };
                    row.onclick = function() {
                        var apiKey = localStorage.getItem('google_maps_api_key') || '';
                        var routeModal = document.getElementById('routing-map-modal');
                        var routeIframe = document.getElementById('routing-map-iframe');
                        if (!routeModal || !routeIframe || !apiKey) {
                            alert('No se pudo abrir el mapa. Verifica tu API Key de Google.');
                            return;
                        }
                        // Show route: from the existing order delivery → to the searched ZIP
                        var origin = encodeURIComponent(item.delivery);
                        var destination = encodeURIComponent(zipCode + ', USA');
                        routeIframe.src = 'https://www.google.com/maps/embed/v1/directions?key=' + apiKey + '&origin=' + origin + '&destination=' + destination;
                        routeModal.style.display = 'flex';
                    };
                    row.innerHTML =
                        '<span style="display:flex; align-items:center; gap:5px; color:#1e293b; font-weight:800; min-width:120px;">' +
                        '<i class="fas fa-truck" style="color:#3b82f6;"></i> ' + (trip[17] || '---') + '</span>' +
                        '<span style="color:#64748b; min-width:80px;">' +
                        '<i class="fas fa-expand-arrows-alt" style="color:#6366f1; margin-right:4px;"></i>' + (trip[2] || '---') + '</span>' +
                        '<span style="color:#64748b; min-width:100px;">' +
                        '<i class="fas fa-city" style="color:#10b981; margin-right:4px;"></i>' + (trip[6] || '---') + '</span>' +
                        '<span style="color:#64748b;">' +
                        '<i class="far fa-calendar-alt" style="color:#3b82f6; margin-right:4px;"></i>' + fmtDate(trip[1]) + '</span>' +
                        '<span style="color:#64748b;">' +
                        '<i class="fas fa-box" style="color:#94a3b8; margin-right:4px;"></i>' + (trip[3] || '---') + '</span>' +
                        '<span style="background:#f59e0b; color:white; padding:2px 8px; border-radius:4px; font-size:0.7rem; font-weight:700;">Pending</span>' +
                        '<span style="margin-left:auto; color:#3b82f6; font-size:0.75rem; display:flex; align-items:center; gap:4px; white-space:nowrap;">' +
                        '<i class="fas fa-map-marked-alt"></i> Ver mapa</span>';
                    tripsContainer.appendChild(row);
                });
                card.appendChild(tripsContainer);
                listEl.appendChild(card);
            });
        }

        statusEl.style.display = 'none';
        listEl.style.display = 'block';

    } catch (err) {
        statusEl.style.display = 'none';
        document.getElementById('nearby-trucks-list').style.display = 'block';
        document.getElementById('nearby-trucks-list').innerHTML =
            '<div style="text-align:center; padding:30px 20px;">' +
            '<i class="fas fa-exclamation-triangle" style="font-size:2rem; color:#ef4444; margin-bottom:10px; display:block;"></i>' +
            '<p style="font-weight:700; color:#991b1b; margin:0 0 5px;">Error</p>' +
            '<p style="font-size:0.85rem; color:#64748b; margin:0;">' + (err.message || 'Unknown error occurred') + '</p>' +
            '</div>';
    } finally {
        if (searchBtn) { searchBtn.disabled = false; searchBtn.style.opacity = '1'; }
    }
};

window._canUseDriversNearToday = function () {
    return true;
};

function getFormPickupAddress() {
    const pickupSel = document.getElementById('in-pickup-sel');
    const pickupMan = document.getElementById('in-pickup');
    let origin = (pickupMan && pickupMan.style.display !== 'none')
        ? pickupMan.value
        : (pickupSel ? pickupSel.value : '');
    origin = (origin || '').toString().trim();
    if (!origin || origin === '---' || origin.toLowerCase().includes('select') || origin.toLowerCase().includes('loading')) {
        return '';
    }
    return origin;
}

function getDriversNearHintDay() {
    const from = document.getElementById('f-from-date')?.value || '';
    const to = document.getElementById('f-to-date')?.value || '';
    if (from && to && from === to) return from;
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function usableTripAddress(value) {
    const addr = (value || '').toString().trim();
    if (!addr || addr === '---') return '';
    const lower = addr.toLowerCase();
    if (lower.includes('select') || lower.includes('loading')) return '';
    return addr;
}

function isPendingNearbyTrip(trip) {
    const st = (trip && trip[41] ? trip[41] : '').toString().toUpperCase();
    return st !== 'COMPLETE' && st !== 'PAID' && st !== 'DELIVERED';
}

function formatNearbyOrderDate(iso) {
    const raw = (iso || '').toString().split('T')[0];
    if (!raw) return '';
    if (typeof window.formatDateMMDDYYYY === 'function') return window.formatDateMMDDYYYY(raw);
    const parts = raw.split('-');
    if (parts.length === 3) return parts[1] + '/' + parts[2] + '/' + parts[0];
    return raw;
}

const NEARBY_MAX_MILES = 120;
const NEARBY_MAX_DAYS = 4;
const NEARBY_CACHE_KEY = 'rp_drivers_nearby_cache_v1';

function nearbyNormAddr(addr) {
    return (addr || '').toString().trim().toUpperCase().replace(/\s+/g, ' ');
}

function nearbyLocalISODate() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function getNearbyRefDate() {
    const formDate = (document.getElementById('in-date')?.value || '').toString().split('T')[0];
    return formDate || nearbyLocalISODate();
}

function nearbyDaysApart(a, b) {
    const da = Date.parse(String(a || '').split('T')[0] + 'T00:00:00');
    const db = Date.parse(String(b || '').split('T')[0] + 'T00:00:00');
    if (!da || !db) return 999;
    return Math.abs(Math.round((da - db) / 86400000));
}

function nearbyLatLngPlain(ll) {
    if (!ll) return null;
    const lat = typeof ll.lat === 'function' ? ll.lat() : ll.lat;
    const lng = typeof ll.lng === 'function' ? ll.lng() : (ll.lng != null ? ll.lng : ll.lon);
    if (lat == null || lng == null) return null;
    return { lat: Number(lat), lng: Number(lng) };
}

function loadNearbyMapsCache() {
    try {
        const raw = localStorage.getItem(NEARBY_CACHE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return { distances: {}, routes: {} };
        return {
            distances: parsed.distances && typeof parsed.distances === 'object' ? parsed.distances : {},
            routes: parsed.routes && typeof parsed.routes === 'object' ? parsed.routes : {}
        };
    } catch (e) {
        return { distances: {}, routes: {} };
    }
}

function saveNearbyMapsCache(data) {
    try {
        localStorage.setItem(NEARBY_CACHE_KEY, JSON.stringify({
            distances: data.distances || {},
            routes: data.routes || {}
        }));
    } catch (e) {
        try {
            const slim = { distances: data.distances || {}, routes: {} };
            const keys = Object.keys(data.routes || {});
            keys.slice(Math.max(0, keys.length - 80)).forEach(k => { slim.routes[k] = data.routes[k]; });
            localStorage.setItem(NEARBY_CACHE_KEY, JSON.stringify(slim));
        } catch (err) {
            console.warn('Could not save nearby maps cache', err);
        }
    }
}

function nearbyDistKey(origin, dest) {
    return nearbyNormAddr(origin) + '||' + nearbyNormAddr(dest);
}

function nearbyRouteKey(origin, dest) {
    return nearbyNormAddr(origin) + ' => ' + nearbyNormAddr(dest);
}

function getCachedNearbyDistance(origin, dest) {
    const store = loadNearbyMapsCache();
    return store.distances[nearbyDistKey(origin, dest)] || null;
}

function putCachedNearbyDistances(origin, distByDelivery) {
    const store = loadNearbyMapsCache();
    Object.keys(distByDelivery || {}).forEach(dest => {
        const info = distByDelivery[dest];
        if (!info || !isFinite(info.miles)) return;
        store.distances[nearbyDistKey(origin, dest)] = {
            miles: info.miles,
            distanceText: info.distanceText,
            durationText: info.durationText
        };
    });
    saveNearbyMapsCache(store);
}

function hydrateCachedNearbyRoute(saved) {
    if (!saved) return null;
    const start = saved.start && typeof google !== 'undefined' && google.maps
        ? new google.maps.LatLng(saved.start.lat, saved.start.lng) : null;
    const end = saved.end && typeof google !== 'undefined' && google.maps
        ? new google.maps.LatLng(saved.end.lat, saved.end.lng) : null;
    let path = [];
    if (saved.encoded) path = decodeRoutesPolyline(saved.encoded);
    if ((!path || !path.length) && start && end) path = [start, end];
    if (!path.length) return null;
    return { error: null, path: path, start: start, end: end, encoded: saved.encoded || '' };
}

function putCachedNearbyRoute(origin, dest, result) {
    if (!result || result.error || !result.path || !result.path.length) return;
    const store = loadNearbyMapsCache();
    let encoded = result.encoded || '';
    if (!encoded && google.maps.geometry && google.maps.geometry.encoding) {
        try { encoded = google.maps.geometry.encoding.encodePath(result.path); } catch (e) { encoded = ''; }
    }
    store.routes[nearbyRouteKey(origin, dest)] = {
        encoded: encoded,
        start: nearbyLatLngPlain(result.start || result.path[0]),
        end: nearbyLatLngPlain(result.end || result.path[result.path.length - 1])
    };
    saveNearbyMapsCache(store);
}

function collectTodayDriverDrops() {
    const pools = [window.allTripsUnfiltered, window.currentTrips];
    const byId = new Map();
    pools.forEach(pool => {
        if (!Array.isArray(pool)) return;
        pool.forEach(trip => {
            if (trip && trip[0]) byId.set(trip[0], trip);
        });
    });

    const items = [];
    const refDate = getNearbyRefDate();
    const currentOrder = (document.getElementById('in-order')?.value || '').toString().trim().toUpperCase();
    byId.forEach(trip => {
        if (!isPendingNearbyTrip(trip)) return;
        const driver = (trip[17] || '').toString().trim();
        const pickup = usableTripAddress(trip[7]);
        const delivery = usableTripAddress(trip[8]);
        if (!driver || driver === '---') return;
        if (!pickup || !delivery) return;
        const date = (trip[1] || '').toString().split('T')[0];
        if (nearbyDaysApart(date, refDate) > NEARBY_MAX_DAYS) return;
        const orderNo = (trip[5] || trip[4] || '').toString().trim();
        if (currentOrder && orderNo && currentOrder === orderNo.toUpperCase() && !currentOrder.includes('XXXX')) return;
        const city = (trip[6] || '').toString().trim();
        const tripId = String(trip[0]);
        items.push({
            tripId: tripId,
            itemKey: tripId,
            driver: driver,
            delivery: delivery,
            pickup: pickup,
            orderNo: orderNo,
            city: city,
            status: (trip[41] || 'PENDING_PAYMENT').toString(),
            date: date,
            pending: true,
            tripCount: 1,
            legs: [{ pickup: pickup, delivery: delivery, orderNo: orderNo, city: city, date: date }],
            color: '#0f766e'
        });
    });
    return items;
}

const DRIVERS_NEAR_ROUTE_COLORS = ['#0f766e', '#2563eb', '#c2410c', '#7c3aed', '#be123c', '#0369a1', '#a16207', '#15803d', '#4338ca', '#0e7490'];

function latLngFromRoutesPoint(point) {
    if (!point) return null;
    if (typeof point.lat === 'function') return point;
    const ll = point.latLng || point;
    const lat = ll.latitude != null ? ll.latitude : ll.lat;
    const lng = ll.longitude != null ? ll.longitude : (ll.lng != null ? ll.lng : ll.lon);
    if (lat == null || lng == null) return null;
    return new google.maps.LatLng(Number(lat), Number(lng));
}

function decodeRoutesPolyline(encoded) {
    if (!encoded) return [];
    if (google.maps.geometry && google.maps.geometry.encoding) {
        return google.maps.geometry.encoding.decodePath(encoded);
    }
    return [];
}

async function fetchComputeRoute(apiKey, origin, destination) {
    const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': 'routes.polyline.encodedPolyline,routes.legs.polyline.encodedPolyline,routes.legs.startLocation,routes.legs.endLocation'
        },
        body: JSON.stringify({
            origin: { address: origin },
            destination: { address: destination },
            travelMode: 'DRIVE',
            routingPreference: 'TRAFFIC_UNAWARE'
        })
    });
    if (!res.ok) {
        let detail = '';
        try { detail = await res.text(); } catch (e) { detail = ''; }
        console.warn('Routes API HTTP', res.status, detail);
        return { error: 'HTTP ' + res.status, path: [], start: null, end: null };
    }
    const data = await res.json();
    const route = data.routes && data.routes[0];
    if (!route) return { error: 'NO_ROUTE', path: [], start: null, end: null };
    const encoded = (route.polyline && route.polyline.encodedPolyline) || '';
    let path = decodeRoutesPolyline(encoded);
    if ((!path || !path.length) && Array.isArray(route.legs)) {
        path = [];
        route.legs.forEach(leg => {
            const chunk = decodeRoutesPolyline(leg.polyline && leg.polyline.encodedPolyline);
            if (chunk && chunk.length) path = path.concat(chunk);
        });
    }
    const start = latLngFromRoutesPoint(route.legs && route.legs[0] && route.legs[0].startLocation);
    const lastLeg = route.legs && route.legs[route.legs.length - 1];
    const end = latLngFromRoutesPoint(lastLeg && lastLeg.endLocation);
    return { error: null, path: path, start: start, end: end, encoded: encoded };
}

function fetchLegacyDirections(origin, destination) {
    return new Promise(resolve => {
        if (typeof google === 'undefined' || !google.maps || !google.maps.DirectionsService) {
            resolve(null);
            return;
        }
        const ds = new google.maps.DirectionsService();
        const timer = setTimeout(() => resolve(null), 15000);
        ds.route({
            origin: origin,
            destination: destination,
            travelMode: google.maps.TravelMode.DRIVING
        }, (result, status) => {
            clearTimeout(timer);
            if (status !== 'OK' || !result || !result.routes || !result.routes[0]) {
                resolve(null);
                return;
            }
            const r = result.routes[0];
            const lastLeg = r.legs[r.legs.length - 1];
            resolve({
                error: null,
                path: r.overview_path || [],
                start: r.legs[0] && r.legs[0].start_location,
                end: lastLeg && lastLeg.end_location
            });
        });
    });
}

async function requestDriverRoute(apiKey, origin, destination, cache) {
    const key = nearbyRouteKey(origin, destination);
    if (cache[key]) return cache[key];
    const persisted = loadNearbyMapsCache().routes[key];
    const hydrated = hydrateCachedNearbyRoute(persisted);
    if (hydrated) {
        cache[key] = hydrated;
        return hydrated;
    }
    let result = null;
    try {
        result = await fetchComputeRoute(apiKey, origin, destination);
    } catch (err) {
        console.warn('Routes fetch failed', err);
        result = { error: err.message || 'FETCH', path: [], start: null, end: null };
    }
    if (!result || !result.path || !result.path.length) {
        const legacy = await fetchLegacyDirections(origin, destination);
        if (legacy && legacy.path && legacy.path.length) result = legacy;
    }
    cache[key] = result || { error: 'NO_ROUTE', path: [], start: null, end: null };
    if (cache[key] && cache[key].path && cache[key].path.length) putCachedNearbyRoute(origin, destination, cache[key]);
    return cache[key];
}

function clearDriversNearMap() {
    const state = window._driversNearMapState;
    if (!state) return;
    (state.markers || []).forEach(m => m.setMap(null));
    (state.polylines || []).forEach(p => p.setMap(null));
    window._driversNearMapState = null;
}

window.closeDriversNearToday = function () {
    const modal = document.getElementById('drivers-near-today-modal');
    if (modal) modal.style.display = 'none';
    clearDriversNearMap();
};

window.highlightDriversNearRoute = function (itemKey, opts) {
    const state = window._driversNearMapState;
    if (!state) return;
    const key = (itemKey || '').toString().trim();
    const doFit = !(opts && opts.fit === false);
    Object.keys(state.byDriver || {}).forEach(name => {
        const layer = state.byDriver[name];
        const active = name === key;
        (layer.loadedLines || []).forEach(line => {
            line.setOptions({
                strokeOpacity: active ? 1 : 0.35,
                strokeWeight: active ? 7 : 4,
                zIndex: active ? 80 : 12
            });
        });
        (layer.deadheadLines || []).forEach(line => {
            line.setOptions({
                strokeOpacity: active ? 0 : 0,
                icons: [{
                    icon: { path: 'M 0,-1 0,1', strokeOpacity: active ? 1 : 0.35, scale: 3, strokeColor: layer.color },
                    offset: '0',
                    repeat: '12px'
                }],
                zIndex: active ? 85 : 11
            });
        });
        (layer.markers || []).forEach(marker => {
            marker.setOpacity(active ? 1 : 0.55);
            marker.setZIndex(active ? 90 : 20);
        });
    });
    document.querySelectorAll('#drivers-near-today-list [data-item-key]').forEach(card => {
        const active = (card.getAttribute('data-item-key') || '') === key;
        card.style.background = active ? '#ecfdf5' : '#ffffff';
        card.style.borderColor = active ? '#0f766e' : '#e2e8f0';
        card.style.boxShadow = active ? '0 0 0 2px rgba(15,118,110,0.18)' : 'none';
    });
    const layer = state.byDriver[key];
    if (doFit && layer && layer.bounds && !layer.bounds.isEmpty() && state.map) {
        const fit = new google.maps.LatLngBounds();
        if (state.originLoc) fit.extend(state.originLoc);
        const sw = layer.bounds.getSouthWest();
        const ne = layer.bounds.getNorthEast();
        if (sw) fit.extend(sw);
        if (ne) fit.extend(ne);
        state.map.fitBounds(fit, 70);
    }
};

function addLoadedRouteLine(map, path, color, onClick) {
    return new google.maps.Polyline({
        map: map,
        path: path,
        geodesic: path.length === 2,
        strokeColor: color,
        strokeOpacity: 0.95,
        strokeWeight: 5,
        zIndex: 20,
        icons: [{
            icon: {
                path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
                scale: 3.5,
                fillColor: color,
                fillOpacity: 1,
                strokeColor: '#ffffff',
                strokeWeight: 1
            },
            offset: '50%',
            repeat: '90px'
        }]
    });
}

function addDeadheadLine(map, path, color) {
    return new google.maps.Polyline({
        map: map,
        path: path,
        geodesic: path.length === 2,
        strokeColor: color,
        strokeOpacity: 0,
        strokeWeight: 4,
        zIndex: 15,
        icons: [{
            icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, scale: 3, strokeColor: color },
            offset: '0',
            repeat: '12px'
        }]
    });
}

function shortDriverLabel(name, rank) {
    const parts = (name || '').toString().trim().split(/\s+/);
    const first = parts[0] || name || '';
    return rank + ' ' + first;
}

async function drawDriversNearRoutes(apiKey, origin, ranked, statusText) {
    const mapEl = document.getElementById('drivers-near-today-map');
    const msgEl = document.getElementById('drivers-near-today-map-msg');
    if (msgEl) { msgEl.style.display = 'none'; msgEl.textContent = ''; }
    if (!mapEl || typeof google === 'undefined' || !google.maps) return;

    clearDriversNearMap();
    const map = new google.maps.Map(mapEl, {
        zoom: 7,
        center: { lat: 27.8, lng: -81.7 },
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true
    });
    const info = new google.maps.InfoWindow();
    const state = { map: map, markers: [], polylines: [], byDriver: {}, cache: {}, originLoc: null };
    window._driversNearMapState = state;
    const allBounds = new google.maps.LatLngBounds();
    let drawn = 0;
    let lastError = '';

    const extendAll = function (loc, layer) {
        if (!loc) return;
        allBounds.extend(loc);
        if (layer) layer.bounds.extend(loc);
    };

    if (ranked[0] && ranked[0].delivery) {
        if (statusText) statusText.textContent = 'Marking this order pickup...';
        const originRoute = await requestDriverRoute(apiKey, origin, ranked[0].delivery, state.cache);
        if (originRoute.error) lastError = originRoute.error;
        state.originLoc = originRoute.start || null;
        if (state.originLoc) {
            extendAll(state.originLoc);
            const originMarker = new google.maps.Marker({
                map: map,
                position: state.originLoc,
                title: 'PICK UP THIS ORDER',
                zIndex: 300,
                icon: {
                    path: google.maps.SymbolPath.CIRCLE,
                    scale: 14,
                    fillColor: '#f59e0b',
                    fillOpacity: 1,
                    strokeColor: '#ffffff',
                    strokeWeight: 3
                },
                label: { text: '★', color: '#78350f', fontSize: '14px', fontWeight: '900' }
            });
            originMarker.addListener('click', function () {
                info.setContent('<div style="font-weight:800;color:#92400e;margin-bottom:4px;">Pick up this order here</div><div style="font-size:12px;color:#475569;max-width:240px;">' + origin + '</div>');
                info.open(map, originMarker);
            });
            state.markers.push(originMarker);
            info.setContent('<div style="font-weight:800;color:#92400e;">Pick up this order</div><div style="font-size:12px;color:#475569;max-width:240px;">' + origin + '</div>');
            info.open(map, originMarker);
        }
    }

    for (let i = 0; i < ranked.length; i++) {
        const item = ranked[i];
        const color = DRIVERS_NEAR_ROUTE_COLORS[i % DRIVERS_NEAR_ROUTE_COLORS.length];
        item.color = color;
        const itemKey = item.itemKey || String(item.tripId || i);
        item.itemKey = itemKey;
        const layer = { polylines: [], loadedLines: [], deadheadLines: [], markers: [], bounds: new google.maps.LatLngBounds(), color: color };
        state.byDriver[itemKey] = layer;
        if (state.originLoc) layer.bounds.extend(state.originLoc);
        if (statusText) {
            statusText.textContent = 'Drawing routes... (' + (i + 1) + ' / ' + ranked.length + ') ' + item.driver;
        }

        let lastDrop = null;
        for (let li = 0; li < item.legs.length; li++) {
            const leg = item.legs[li];
            const startAddr = leg.pickup || origin;
            const routed = await requestDriverRoute(apiKey, startAddr, leg.delivery, state.cache);
            if (routed.error) lastError = routed.error;
            const path = (routed.path && routed.path.length)
                ? routed.path
                : [routed.start, routed.end].filter(Boolean);
            if (path.length >= 2) {
                drawn += 1;
                path.forEach(pt => extendAll(pt, layer));
                const line = addLoadedRouteLine(map, path, color);
                line.addListener('click', function () { window.highlightDriversNearRoute(item.itemKey); });
                layer.loadedLines.push(line);
                layer.polylines.push(line);
                state.polylines.push(line);
            } else if (path.length === 1) {
                extendAll(path[0], layer);
            }
            const pickLoc = routed.start || (path.length ? path[0] : null);
            const dropLoc = routed.end || (path.length ? path[path.length - 1] : null);
            lastDrop = dropLoc || lastDrop;
            if (pickLoc) {
                const pMarker = new google.maps.Marker({
                    map: map,
                    position: pickLoc,
                    title: item.driver + ' picks up: ' + startAddr,
                    zIndex: 35,
                    icon: {
                        path: google.maps.SymbolPath.CIRCLE,
                        scale: 7,
                        fillColor: '#ffffff',
                        fillOpacity: 1,
                        strokeColor: color,
                        strokeWeight: 3
                    }
                });
                pMarker.addListener('click', function () { window.highlightDriversNearRoute(item.itemKey); });
                layer.markers.push(pMarker);
                state.markers.push(pMarker);
                extendAll(pickLoc, layer);
            }
            if (dropLoc) {
                const marker = new google.maps.Marker({
                    map: map,
                    position: dropLoc,
                    title: item.driver + ' delivers here',
                    label: { text: String(i + 1), color: '#fff', fontSize: '12px', fontWeight: '800' },
                    icon: {
                        path: google.maps.SymbolPath.CIRCLE,
                        scale: 14,
                        fillColor: color,
                        fillOpacity: 1,
                        strokeColor: '#ffffff',
                        strokeWeight: 2
                    },
                    zIndex: 50
                });
                marker.addListener('click', function () {
                    window.highlightDriversNearRoute(item.itemKey);
                    info.setContent(
                        '<div style="font-weight:800;color:' + color + ';margin-bottom:4px;">' + (i + 1) + '. ' + item.driver + '</div>' +
                        '<div style="font-size:12px;color:#334155;max-width:260px;"><b>Loaded:</b> ' + (startAddr || '—') + ' → ' + leg.delivery + '</div>' +
                        '<div style="font-size:12px;color:#64748b;margin-top:4px;max-width:260px;"><b>If assigned:</b> empty miles from that delivery to your pickup.</div>'
                    );
                    info.open(map, marker);
                });
                layer.markers.push(marker);
                state.markers.push(marker);
                extendAll(dropLoc, layer);
            }
            await new Promise(r => setTimeout(r, 80));
        }

        if (lastDrop && origin) {
            const dead = await requestDriverRoute(apiKey, item.delivery, origin, state.cache);
            const deadPath = (dead.path && dead.path.length >= 2)
                ? dead.path
                : [lastDrop, state.originLoc].filter(Boolean);
            if (deadPath.length >= 2) {
                drawn += 1;
                deadPath.forEach(pt => extendAll(pt, layer));
                const dline = addDeadheadLine(map, deadPath, color);
                dline.addListener('click', function () { window.highlightDriversNearRoute(item.itemKey); });
                layer.deadheadLines.push(dline);
                layer.polylines.push(dline);
                state.polylines.push(dline);
            }
        }
    }

    if (!allBounds.isEmpty()) map.fitBounds(allBounds, 56);
    setTimeout(function () {
        google.maps.event.trigger(map, 'resize');
        if (!allBounds.isEmpty()) map.fitBounds(allBounds, 56);
    }, 250);

    if (!drawn && msgEl) {
        msgEl.style.display = 'block';
        msgEl.textContent = 'Could not draw routes (' + (lastError || 'no polyline') + '). Make sure Routes API is allowed on this API key.';
    }
}

window.applySuggestedDriver = function (driverName) {
    if (!window._canUseDriversNearToday()) return;
    const name = (driverName || '').toString().trim();
    if (!name) return;
    const sel = document.getElementById('in-driver');
    if (!sel) return;
    let matched = '';
    for (let i = 0; i < sel.options.length; i++) {
        if ((sel.options[i].value || '').toUpperCase() === name.toUpperCase()) {
            matched = sel.options[i].value;
            break;
        }
    }
    if (!matched) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
        matched = name;
    }
    sel.value = matched;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    window.closeDriversNearToday();
};

window.openDriversNearToday = async function () {
    if (!window._canUseDriversNearToday()) return;

    const origin = getFormPickupAddress();
    if (!origin) {
        alert('Set the Pick Up Address on this order first. The list is sorted by closeness to that pickup.');
        return;
    }

    const refDate = getNearbyRefDate();
    const drivers = collectTodayDriverDrops();
    const modal = document.getElementById('drivers-near-today-modal');
    const listEl = document.getElementById('drivers-near-today-list');
    const statusEl = document.getElementById('drivers-near-today-status');
    const statusText = document.getElementById('drivers-near-today-status-text');
    const subtitle = document.getElementById('drivers-near-today-subtitle');
    if (!modal || !listEl) return;

    if (subtitle) {
        subtitle.textContent = 'Pickup: ' + origin + '  ·  Pending within ' + NEARBY_MAX_DAYS + ' days of ' + formatNearbyOrderDate(refDate) + '  ·  Max ' + NEARBY_MAX_MILES + ' mi  ·  Routes saved in this browser.';
    }

    modal.style.display = 'flex';
    listEl.innerHTML = '';
    if (!drivers.length) {
        listEl.innerHTML = '<div style="text-align:center; padding:40px 20px; color:#64748b;">' +
            '<p style="font-weight:700; color:#134e4a; margin:0 0 6px;">No pending orders in the 4-day window</p>' +
            '<p style="font-size:0.85rem; margin:0;">Need a Pending trip within ' + NEARBY_MAX_DAYS + ' days of ' + formatNearbyOrderDate(refDate) + ', with driver, pickup, and delivery.</p></div>';
        if (statusEl) statusEl.style.display = 'none';
        clearDriversNearMap();
        return;
    }

    if (statusEl) statusEl.style.display = 'flex';
    if (statusText) statusText.textContent = 'Calculating distances...';

    try {
        let apiKey = localStorage.getItem('google_maps_api_key') || '';
        if (!apiKey) {
            const userKey = prompt('Enter your Google Maps API Key to calculate distances:');
            if (userKey) {
                localStorage.setItem('google_maps_api_key', userKey.trim());
                apiKey = userKey.trim();
            } else {
                throw new Error('No API key was provided.');
            }
        }

        if (typeof google === 'undefined' || !google.maps) {
            if (typeof window.loadGoogleMapsScript === 'function') {
                await window.loadGoogleMapsScript(apiKey);
            } else {
                throw new Error('Google Maps SDK is not available.');
            }
        }

        const uniqueDeliveries = [...new Set(drivers.map(d => d.delivery).filter(Boolean))];
        const distByDelivery = {};
        const missingDeliveries = [];
        uniqueDeliveries.forEach(dest => {
            const cached = getCachedNearbyDistance(origin, dest);
            if (cached) distByDelivery[dest] = cached;
            else missingDeliveries.push(dest);
        });
        const service = new google.maps.DistanceMatrixService();
        const BATCH_SIZE = 25;

        if (!missingDeliveries.length && statusText) {
            statusText.textContent = 'Using saved distances...';
        }

        for (let i = 0; i < missingDeliveries.length; i += BATCH_SIZE) {
            const batch = missingDeliveries.slice(i, i + BATCH_SIZE);
            if (statusText) {
                statusText.textContent = 'Calculating distances... (' + Math.min(i + BATCH_SIZE, missingDeliveries.length) + ' / ' + missingDeliveries.length + ')';
            }
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Google API timeout')), 20000);
                service.getDistanceMatrix({
                    origins: [origin],
                    destinations: batch,
                    travelMode: google.maps.TravelMode.DRIVING,
                    unitSystem: google.maps.UnitSystem.IMPERIAL,
                }, (response, status) => {
                    clearTimeout(timer);
                    if (status !== 'OK') {
                        reject(new Error('Google API Error: ' + status));
                        return;
                    }
                    response.rows[0].elements.forEach((el, idx) => {
                        if (el.status === 'OK') {
                            distByDelivery[batch[idx]] = {
                                miles: el.distance.value * 0.000621371,
                                distanceText: el.distance.text,
                                durationText: el.duration.text
                            };
                        } else {
                            distByDelivery[batch[idx]] = { miles: Number.POSITIVE_INFINITY, distanceText: 'N/A', durationText: el.status };
                        }
                    });
                    resolve();
                });
            });
        }
        if (missingDeliveries.length) putCachedNearbyDistances(origin, distByDelivery);

        const ranked = drivers.map(d => Object.assign({}, d, distByDelivery[d.delivery] || {
            miles: Number.POSITIVE_INFINITY,
            distanceText: 'N/A',
            durationText: ''
        })).filter(d => isFinite(d.miles) && d.miles <= NEARBY_MAX_MILES).sort((a, b) => a.miles - b.miles);

        if (!ranked.length) {
            if (statusEl) statusEl.style.display = 'none';
            listEl.innerHTML = '<div style="text-align:center; padding:40px 20px; color:#64748b;">' +
                '<p style="font-weight:700; color:#134e4a; margin:0 0 6px;">No pending orders within ' + NEARBY_MAX_MILES + ' miles</p>' +
                '<p style="font-size:0.85rem; margin:0;">There are pending trips in the 4-day window, but all drop-offs are farther than ' + NEARBY_MAX_MILES + ' miles from this pickup.</p></div>';
            clearDriversNearMap();
            return;
        }

        if (statusText) statusText.textContent = 'Drawing routes...';
        await drawDriversNearRoutes(apiKey, origin, ranked, statusText);

        listEl.innerHTML = '';
        ranked.forEach((item, idx) => {
            const card = document.createElement('div');
            card.setAttribute('data-item-key', item.itemKey || String(item.tripId || idx));
            card.style.cssText = 'border:1px solid #e2e8f0; border-radius:12px; margin-bottom:10px; padding:12px 14px; cursor:pointer; background:#ffffff; display:flex; justify-content:space-between; align-items:flex-start; gap:12px;';
            card.onclick = function () { window.highlightDriversNearRoute(item.itemKey); };

            let badgeColor = '#10b981';
            if (!isFinite(item.miles)) badgeColor = '#94a3b8';
            else if (item.miles > 50) badgeColor = '#ef4444';
            else if (item.miles > 25) badgeColor = '#f59e0b';

            const rank = idx + 1;
            const dateLabel = formatNearbyOrderDate(item.date);
            const pickupAddr = item.pickup || '—';
            const deliveryAddr = item.delivery || '—';
            const legsHtml = '<div style="margin-top:6px;">' +
                (dateLabel ? '<div style="font-size:0.72rem; font-weight:800; color:#0f766e; margin-bottom:6px;"><i class="far fa-calendar-alt" style="margin-right:4px;"></i>' + dateLabel + '</div>' : '') +
                '<div style="font-size:0.68rem; font-weight:800; color:#0f766e; letter-spacing:0.04em;">PICKUP</div>' +
                '<div style="font-size:0.78rem; color:#334155; margin-top:2px; line-height:1.35; word-break:break-word;">' +
                pickupAddr + '</div>' +
                '<div style="font-size:0.68rem; font-weight:800; color:#0f766e; letter-spacing:0.04em; margin-top:8px;">DELIVERY</div>' +
                '<div style="font-size:0.78rem; color:#334155; margin-top:2px; line-height:1.35; word-break:break-word;">' +
                deliveryAddr + '</div>' +
                '</div>';
            card.innerHTML =
                '<div style="min-width:0; flex:1;">' +
                '<div style="font-weight:800; color:#134e4a; font-size:0.95rem; display:flex; align-items:center; gap:8px;">' +
                '<span style="background:' + (item.color || '#0f766e') + '; color:white; width:22px; height:22px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:0.7rem;">' + rank + '</span>' +
                '<i class="fas fa-truck"></i> ' + item.driver + '</div>' +
                legsHtml +
                '</div>' +
                '<div style="text-align:right; flex-shrink:0;">' +
                '<div style="background:' + badgeColor + '; color:white; padding:4px 10px; border-radius:16px; font-size:0.78rem; font-weight:800; white-space:nowrap;">' +
                item.distanceText + '</div>' +
                (item.durationText ? '<div style="font-size:0.72rem; color:#64748b; margin-top:4px;">~' + item.durationText + '</div>' : '') +
                '<button type="button" class="drivers-near-use-btn" style="margin-top:8px; background:#0f766e; color:white; border:none; border-radius:8px; padding:6px 10px; font-size:0.7rem; font-weight:800; cursor:pointer;">Use driver</button>' +
                '</div>';
            const useBtn = card.querySelector('.drivers-near-use-btn');
            if (useBtn) {
                useBtn.onclick = function (ev) {
                    ev.stopPropagation();
                    window.applySuggestedDriver(item.driver);
                };
            }
            listEl.appendChild(card);
        });
        if (statusEl) statusEl.style.display = 'none';
        if (ranked[0]) window.highlightDriversNearRoute(ranked[0].itemKey, { fit: false });
    } catch (err) {
        if (statusEl) statusEl.style.display = 'none';
        listEl.innerHTML =
            '<div style="text-align:center; padding:30px 20px;">' +
            '<p style="font-weight:700; color:#991b1b; margin:0 0 5px;">Error</p>' +
            '<p style="font-size:0.85rem; color:#64748b; margin:0;">' + (err.message || 'Unknown error') + '</p></div>';
    }
};

// Close modal when clicking outside (on the dark backdrop)
document.addEventListener('DOMContentLoaded', function() {
    var modal = document.getElementById('nearby-trucks-modal');
    if (modal) {
        modal.addEventListener('click', function(e) {
            if (e.target === modal) window.closeNearbyTrucksModal();
        });
    }
    var nearModal = document.getElementById('drivers-near-today-modal');
    if (nearModal) {
        nearModal.addEventListener('click', function(e) {
            if (e.target === nearModal) window.closeDriversNearToday();
        });
    }
    
    window.populateYardServicesDatalist = function() {
        const datalist = document.getElementById('yard-services-datalist');
        if (!datalist) return;
        const services = new Set();
        const trips = window.allTripsUnfiltered || window.currentTrips || [];
        
        trips.forEach(row => {
            const yardDesc = row[12];
            if (yardDesc && yardDesc !== '---' && yardDesc !== 'NO' && yardDesc !== 'YES') {
                if (yardDesc.startsWith('[')) {
                    try {
                        const parsed = JSON.parse(yardDesc);
                        if (Array.isArray(parsed)) {
                            parsed.forEach(p => {
                                if (p.desc) services.add(p.desc.trim().toUpperCase());
                            });
                        }
                    } catch(e) {}
                } else if (!yardDesc.startsWith('{')) {
                    services.add(yardDesc.trim().toUpperCase());
                }
            }
        });

        datalist.innerHTML = '';
        services.forEach(s => {
            const opt = document.createElement('option');
            opt.value = s;
            datalist.appendChild(opt);
        });

        const extraList = document.getElementById('trans-extras-datalist');
        if (extraList) {
            const extraNames = new Set();
            trips.forEach(row => {
                const extras = window.parseTransExtras ? window.parseTransExtras(row[81]) : [];
                extras.forEach(p => {
                    if (p.desc) extraNames.add(p.desc.trim().toUpperCase());
                });
            });
            extraList.innerHTML = '';
            extraNames.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                extraList.appendChild(opt);
            });
        }
    };
});

// --- MASS DELETE ORDERS ---
window.toggleDeleteSelectedBtn = function() {
    const btn = document.getElementById('btn-delete-selected');
    if (btn) {
        const canDelete = typeof window.isAdmin === 'function' && window.isAdmin();
        if (canDelete && window.selectedTripIds && window.selectedTripIds.length > 0) {
            btn.style.display = 'flex';
        } else {
            btn.style.display = 'none';
        }
    }
};

let isDuplicatingTrip = false;

window.duplicateTrip = async function (tripId) {
    if (isDuplicatingTrip) return;

    const role = (window.currentUserRole || '').toLowerCase().trim();
    if (role === 'student') {
        alert("Students cannot create or modify calendar orders.");
        return;
    }

    if (!tripId || !Array.isArray(window.currentTrips)) return;

    const source = window.currentTrips.find(t => t[0] === tripId);
    if (!source) {
        alert("No se encontró la orden seleccionada.");
        return;
    }

    isDuplicatingTrip = true;
    try {
        const clone = [...source];
        const newTripId = window.newTripIdForDb();

        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
        let ordSuffix = '';
        for (let i = 0; i < 4; i++) ordSuffix += chars.charAt(Math.floor(Math.random() * chars.length));
        const newOrderNo = 'ORD-' + ordSuffix;

        clone[0] = newTripId;
        clone[5] = newOrderNo;

        clone[30] = 'PEND';
        clone[31] = 'PEND';
        clone[32] = 'PEND';
        clone[33] = 'PEND';
        clone[34] = 'PEND';
        clone[40] = false;
        clone[41] = 'PENDING_PAYMENT';
        clone[52] = 'PEND';
        clone[54] = '';
        clone[55] = [];
        clone[56] = '';
        clone[57] = 'NO';
        clone[59] = '';
        clone[60] = window.userEmail || '---';
        clone[61] = clone[60];
        clone[62] = false;
        clone[63] = null;
        clone[64] = 0;
        if (clone.length > 75) clone[75] = null;
        clone[85] = '';
        clone[86] = '';
        clone[87] = '';
        clone[88] = '';
        clone[89] = '';
        clone[90] = '';
        clone[92] = '';
        clone[93] = true;
        clone[94] = '';

        const qty = parseInt(clone[53]) || 1;
        let pending = 0;
        pending += (parseFloat(String(clone[13]).replace(/[$,]/g, '')) || 0) * qty;
        pending += (parseFloat(String(clone[18]).replace(/[$,]/g, '')) || 0) * qty;
        pending += (parseFloat(String(clone[20]).replace(/[$,]/g, '')) || 0) * qty;
        pending += parseFloat(String(clone[22]).replace(/[$,]/g, '')) || 0;
        clone[35] = `$${pending.toFixed(2)}`;

        const dbObj = mapArrayToTrip(clone);
        dbObj.trip_id = newTripId;

        const noteStr = (clone[25] === '---' || !clone[25]) ? '' : String(clone[25]).trim();
        const yardData = {
            container_no: (clone[3] || '---').toString().trim().toUpperCase(),
            size: clone[2] || '---',
            type: (clone[44] === '---' ? 'DRY' : clone[44]) || 'DRY',
            condition: (clone[45] === '---' ? 'USED' : clone[45]) || 'USED',
            origin_release: newOrderNo,
            notes: noteStr,
            customer_name: clone[11] || '---',
            customer_phone: (clone[23] === '---' ? '' : clone[23]) || '',
            daily_rate: parseFloat(clone[14]) || 0,
            liftCostStr: ''
        };

        const { error: rpcErr } = await db.rpc('sync_order_with_yard', {
            p_trip_id: newTripId,
            p_trip_data: dbObj,
            p_order_no: newOrderNo,
            p_is_finalized: false,
            p_move_to_yard: false,
            p_yard_data: yardData
        });
        if (rpcErr) throw rpcErr;

        const { trip_id: _ignoredId, ...masterPayload } = dbObj;
        masterPayload.move_to_yard = false;
        await db.from('trips').update(masterPayload).eq('trip_id', newTripId);

        const newRowData = [...clone];

        if (!window.currentTrips) window.currentTrips = [];
        if (!window.currentTrips.some(t => t[0] === newTripId)) {
            window.currentTrips.push(newRowData);
        } else {
            const idx = window.currentTrips.findIndex(t => t[0] === newTripId);
            if (idx !== -1) window.currentTrips[idx] = newRowData;
        }

        if (!window.allTripsUnfiltered) window.allTripsUnfiltered = [];
        if (!window.allTripsUnfiltered.some(t => t[0] === newTripId)) {
            window.allTripsUnfiltered.push(newRowData);
        } else {
            const idx = window.allTripsUnfiltered.findIndex(t => t[0] === newTripId);
            if (idx !== -1) window.allTripsUnfiltered[idx] = newRowData;
        }

        if (window.logActivity) {
            window.logActivity('DUPLICATED_ORDER', `Duplicó orden ${source[5]} → ${newOrderNo}`);
        }

        if (window.showToast) {
            window.showToast(`Orden duplicada: ${newOrderNo}`, 'success');
        } else {
            alert(`Orden duplicada correctamente: ${newOrderNo}`);
        }

        if (typeof window.loadTableData === 'function') {
            await window.loadTableData(window.currentTrips);
        }
    } catch (err) {
        console.error('duplicateTrip failed:', err);
        alert('ERROR al duplicar: ' + (err.message || 'Unknown error'));
    } finally {
        isDuplicatingTrip = false;
    }
};

function orderDeleteInventoryFlags(rowData) {
    const facts = window.ReleaseStock.factsFromRow(rowData);
    return {
        wasFinalized: window.ReleaseStock.isFinished(facts),
        wouldRestockRelease: window.ReleaseStock.countsAsPicked(facts),
        relNo: rowData[4],
        containers: facts.numbers,
        wasToYard: !!rowData[62]
    };
}

function filterRentalsForCalendarOrder(rowData, rentalList) {
    const orderNoForDel = (rowData[5] || '---').trim();
    const containerNoForDel = (rowData[3] || '').trim().toUpperCase();
    if (orderNoForDel === '---') return [];
    const orderNoLower = orderNoForDel.toLowerCase();
    const contNoLower = containerNoForDel.toLowerCase();
    return (rentalList || []).filter(r => {
        if (r.is_deleted) return false;
        const rCont = (r.container_no || '').trim().toLowerCase();
        if (contNoLower && rCont !== contNoLower) return false;
        const rOrder = (r.order_number || r.release_no || '').trim().toLowerCase();
        if (rOrder === orderNoLower) return true;
        if (orderNoLower.startsWith('ord-') && (rOrder === '' || rOrder === '---')) return true;
        return false;
    });
}

async function fetchRentalsForCalendarOrder(rowData) {
    const cached = filterRentalsForCalendarOrder(rowData, window.currentRentals || []);
    if (cached.length > 0) return cached;
    const orderNoForDel = (rowData[5] || '---').trim();
    const containerNoForDel = (rowData[3] || '').trim().toUpperCase();
    if (orderNoForDel === '---' || !window.db) return [];
    try {
        let q = window.db.from('rentals').select('*').eq('release_no', orderNoForDel).or('is_deleted.eq.false,is_deleted.is.null');
        if (containerNoForDel) q = q.eq('container_no', containerNoForDel);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.warn('[Calendar delete] Could not load rentals:', err);
        return [];
    }
}

async function fetchYardRowsForCalendarOrder(rowData) {
    const orderNo = (rowData[5] || '---').trim();
    const containerNo = (rowData[3] || '').trim().toUpperCase();
    if (orderNo === '---' || !window.db) return [];
    try {
        let q = window.db.from('yard_stock').select('id, status, notes, origin_release, container_no')
            .eq('origin_release', orderNo)
            .or('is_deleted.eq.false,is_deleted.is.null');
        if (containerNo) q = q.eq('container_no', containerNo);
        const { data, error } = await q;
        if (error) throw error;
        return data || [];
    } catch (err) {
        console.warn('[Calendar delete] Could not load yard rows:', err);
        return [];
    }
}

async function summarizeBillingForOrderDelete(tripId, rentals) {
    if (typeof window.loadReceivables === 'function') {
        const list = window.receivablesData && window.receivablesData.invoices;
        if (!list || !list.length) await window.loadReceivables();
    }
    const invoices = (window.receivablesData && window.receivablesData.invoices) || [];
    const tripIdStr = String(tripId || '');
    const ridTags = (rentals || []).map(r => 'RENTAL_ID:' + r.id);
    let pending = 0;
    let paid = 0;
    let writtenOff = 0;
    invoices.forEach(inv => {
        const blob = (inv.trip_ids || '').toString();
        if (!blob) return;
        const linkedTrip = tripIdStr && blob.includes(tripIdStr);
        const linkedRental = ridTags.some(tag => blob.includes(tag));
        if (!linkedTrip && !linkedRental) return;
        const st = (inv.status || '').toLowerCase();
        if (st === 'paid') paid += 1;
        else if (st === 'written off') writtenOff += 1;
        else pending += 1;
    });
    return { pending, paid, writtenOff, total: pending + paid + writtenOff };
}

window.assessOrderDeleteRisk = async function(rowData) {
    const orderNo = (rowData[5] || '---').trim();
    const containerNo = (rowData[3] || '---').trim().toUpperCase();
    const inv = orderDeleteInventoryFlags(rowData);
    const rentals = await fetchRentalsForCalendarOrder(rowData);
    const yardRows = await fetchYardRowsForCalendarOrder(rowData);
    const billing = await summarizeBillingForOrderDelete(rowData[0], rentals);

    const rentalStatuses = rentals.map(r => (r.status || '').toUpperCase());
    const hasActiveRental = rentalStatuses.includes('ACTIVE');
    const hasFinishedRental = rentalStatuses.includes('FINISHED');
    const returnedFromRentalYard = yardRows.some(y => /returned from rental/i.test(y.notes || ''));
    const hasYardForOrder = yardRows.length > 0;

    const bullets = [];
    if (!inv.wasFinalized) {
        bullets.push('La orden está pendiente: no se devolverá stock a Releases.');
    } else if (inv.wouldRestockRelease) {
        bullets.push(inv.containers.length
            ? `Se liberarían ${inv.containers.join(', ')} en el release ${inv.relNo} (si no están en otra orden).`
            : `Esta orden cuenta en el release ${inv.relNo} pero no tiene N. Cont: no se devolverá stock. Revisa Releases.`);
    } else if ((rowData[58] || 'RELEASE') !== 'RELEASE') {
        bullets.push('Origen Yard/Storage: puede revertirse el ítem de yard usado en la salida.');
    } else {
        bullets.push('No se modificará stock en Releases (sin descuento previo o sin release).');
    }

    if (rentals.length) {
        const stLabel = rentalStatuses.join(', ') || '—';
        bullets.push(`Rentals: ${rentals.length} registro(s) (${stLabel}) — se marcarían como eliminados.`);
    }
    if (inv.wasToYard && hasYardForOrder) {
        bullets.push('Move to Yard en Calendar: se quitaría la entrada de yard ligada a esta orden.');
    } else if (hasYardForOrder && (hasFinishedRental || returnedFromRentalYard)) {
        bullets.push('El contenedor está en Yard (renta finalizada): NO se quitará del Yard si solo archivas el calendario.');
    } else if (hasYardForOrder) {
        bullets.push('Hay fila(s) en Yard con este número de orden.');
    }

    bullets.push(
        billing.total
            ? `Account: ${billing.pending} pendiente(s), ${billing.paid} pagada(s), ${billing.writtenOff} write-off.`
            : 'Account: sin facturas ligadas a esta orden/renta.'
    );

    let level = 'green';
    let title = 'Puedes eliminar esta orden';
    let recommendation = 'Es relativamente seguro: el efecto principal es devolver stock a Releases o quitar la orden del calendario.';

    if (billing.paid > 0 || billing.writtenOff > 0) {
        level = 'red';
        title = 'No eliminar desde Calendar';
        recommendation = 'Hay cobros registrados (pagado o write-off). Borrar aquí no arregla Account y rompe el historial. Usa Account para correcciones.';
    } else if (hasFinishedRental || (hasYardForOrder && returnedFromRentalYard)) {
        level = 'orange';
        title = 'No conviene eliminar (renta ya cerrada / en Yard)';
        recommendation = 'Si eliminas con reversión completa, Releases puede sumar stock de más mientras el contenedor sigue en Yard y la renta desaparece — todo descuadrado. Lo recomendado es quitar solo del calendario (sin tocar Releases ni Rentals).';
    } else if (hasActiveRental || billing.pending > 0) {
        level = 'yellow';
        title = 'Eliminar con cuidado';
        recommendation = 'Hay renta activa y/o facturas pendientes. Solo confirma si fue un error al crear la renta y el contenedor aún no terminó en Yard.';
    } else if (inv.wasToYard || rentals.length) {
        level = 'yellow';
        title = 'Eliminar con cuidado';
        recommendation = 'Hay rental o yard ligados. Revisa los puntos abajo antes de confirmar.';
    }

    return {
        level,
        title,
        recommendation,
        bullets,
        orderNo,
        containerNo,
        billing,
        rentals,
        yardRows,
        inv,
        blocked: level === 'red',
        allowFullRevert: level === 'green' || level === 'yellow',
        allowCalendarOnly: level === 'orange' || level === 'yellow'
    };
};

window.showOrderDeleteRiskModal = function(assessment) {
    return new Promise(resolve => {
        const existing = document.getElementById('order-delete-risk-modal');
        if (existing) existing.remove();

        const palette = {
            green: { bg: '#ecfdf5', border: '#6ee7b7', accent: '#047857', icon: 'fa-check-circle' },
            yellow: { bg: '#fefce8', border: '#fde047', accent: '#a16207', icon: 'fa-exclamation-triangle' },
            orange: { bg: '#fff7ed', border: '#fdba74', accent: '#c2410c', icon: 'fa-exclamation-circle' },
            red: { bg: '#fef2f2', border: '#fca5a5', accent: '#b91c1c', icon: 'fa-ban' }
        };
        const p = palette[assessment.level] || palette.yellow;

        const wrap = document.createElement('div');
        wrap.id = 'order-delete-risk-modal';
        wrap.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,0.85);display:flex;align-items:center;justify-content:center;z-index:100000;font-family:Outfit,sans-serif;padding:16px;';

        const listHtml = assessment.bullets.map(b => `<li style="margin-bottom:8px;color:#334155;line-height:1.45;">${b}</li>`).join('');

        const needTypeConfirm = assessment.level === 'yellow' && assessment.allowFullRevert;
        const typeBlock = needTypeConfirm
            ? `<p style="margin:12px 0 6px;font-size:0.85rem;color:#64748b;">Escribe <strong>${assessment.orderNo}</strong> para confirmar eliminación con reversión:</p>
               <input id="order-delete-type-confirm" type="text" autocomplete="off" placeholder="Número de orden"
                 style="width:100%;padding:10px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:0.95rem;box-sizing:border-box;" />`
            : '';

        wrap.innerHTML = `
            <div style="background:white;border-radius:16px;max-width:520px;width:100%;box-shadow:0 25px 50px -12px rgba(0,0,0,0.35);overflow:hidden;">
                <div style="background:${p.bg};border-bottom:2px solid ${p.border};padding:20px 24px;">
                    <div style="display:flex;gap:12px;align-items:flex-start;">
                        <i class="fas ${p.icon}" style="font-size:1.5rem;color:${p.accent};margin-top:2px;"></i>
                        <div>
                            <h2 style="margin:0 0 6px;font-size:1.25rem;color:#0f172a;font-weight:800;">${assessment.title}</h2>
                            <p style="margin:0;font-size:0.9rem;color:#475569;"><strong>Orden:</strong> ${assessment.orderNo} · <strong>Contenedor:</strong> ${assessment.containerNo}</p>
                        </div>
                    </div>
                </div>
                <div style="padding:20px 24px;">
                    <p style="margin:0 0 12px;color:${p.accent};font-weight:700;font-size:0.92rem;">${assessment.recommendation}</p>
                    <p style="margin:0 0 8px;font-size:0.8rem;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.04em;">Qué pasaría</p>
                    <ul style="margin:0 0 16px;padding-left:20px;font-size:0.9rem;">${listHtml}</ul>
                    ${assessment.allowCalendarOnly ? '<p style="font-size:0.82rem;color:#64748b;margin:0 0 12px;"><em>Solo quitar del calendario</em> oculta la orden aquí; no aplica los cambios de Releases, Rentals ni Yard descritos arriba.</p>' : ''}
                    ${typeBlock}
                    <div style="display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;margin-top:16px;">
                        <button type="button" id="order-delete-btn-cancel" class="btn-cancel" style="padding:10px 16px;">Cancelar</button>
                        ${assessment.allowCalendarOnly && !assessment.blocked ? '<button type="button" id="order-delete-btn-calendar-only" style="padding:10px 16px;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;font-weight:700;cursor:pointer;color:#334155;">Solo quitar del calendario</button>' : ''}
                        ${assessment.allowFullRevert && !assessment.blocked && assessment.level !== 'green' ? '<button type="button" id="order-delete-btn-full" style="padding:10px 16px;background:#dc2626;color:white;border:none;border-radius:8px;font-weight:800;cursor:pointer;">Eliminar y revertir todo</button>' : ''}
                        ${assessment.blocked ? '<button type="button" id="order-delete-btn-close" style="padding:10px 16px;background:#0f172a;color:white;border:none;border-radius:8px;font-weight:700;cursor:pointer;">Entendido</button>' : ''}
                        ${assessment.level === 'green' ? '<button type="button" id="order-delete-btn-full" style="padding:10px 16px;background:#059669;color:white;border:none;border-radius:8px;font-weight:800;cursor:pointer;">Eliminar orden</button>' : ''}
                    </div>
                </div>
            </div>`;

        document.body.appendChild(wrap);

        const close = (result) => {
            wrap.remove();
            resolve(result);
        };

        wrap.querySelector('#order-delete-btn-cancel')?.addEventListener('click', () => close({ proceed: false }));
        wrap.querySelector('#order-delete-btn-close')?.addEventListener('click', () => close({ proceed: false }));
        wrap.addEventListener('click', (e) => { if (e.target === wrap) close({ proceed: false }); });

        const fullOpts = {
            revertReleaseStock: true,
            cleanupCalendarYardEntry: true,
            softDeleteRentals: true,
            revertYardSourceItem: true
        };
        const calendarOnlyOpts = {
            revertReleaseStock: false,
            cleanupCalendarYardEntry: false,
            softDeleteRentals: false,
            revertYardSourceItem: false
        };

        const fullBtn = wrap.querySelector('#order-delete-btn-full');
        const typeInput = wrap.querySelector('#order-delete-type-confirm');

        const tryFull = () => {
            if (needTypeConfirm && typeInput) {
                if (typeInput.value.trim() !== assessment.orderNo) {
                    alert('El número de orden no coincide. Escríbelo exactamente para confirmar.');
                    return;
                }
            }
            close({ proceed: true, options: fullOpts });
        };

        if (fullBtn) {
            if (needTypeConfirm && typeInput) {
                fullBtn.disabled = true;
                fullBtn.style.opacity = '0.45';
                typeInput.addEventListener('input', () => {
                    const ok = typeInput.value.trim() === assessment.orderNo;
                    fullBtn.disabled = !ok;
                    fullBtn.style.opacity = ok ? '1' : '0.45';
                });
            }
            fullBtn.addEventListener('click', tryFull);
        }

        wrap.querySelector('#order-delete-btn-calendar-only')?.addEventListener('click', () => {
            close({ proceed: true, options: calendarOnlyOpts });
        });
    });
};

window.confirmAndDeleteOrder = async function(rowData, skipAlertAndReload = false) {
    const assessment = await window.assessOrderDeleteRisk(rowData);
    const choice = await window.showOrderDeleteRiskModal(assessment);
    if (!choice || !choice.proceed) return false;
    await window.performOrderDeletion(rowData, skipAlertAndReload, choice.options);
    return true;
};

window.performOrderDeletion = async function(rowData, skipAlertAndReload = false, deleteOptions = null) {
    const opts = deleteOptions || {
        revertReleaseStock: true,
        cleanupCalendarYardEntry: true,
        softDeleteRentals: true,
        revertYardSourceItem: true
    };

    // --- STOCK REVERSION LOGIC ---
    // Count the containers of this release before deleting; the difference is applied after the delete.
    const wasFinalized = (rowData[41] === 'PAID' || rowData[41] === 'COMPLETE');
    const stockBefore = (opts.revertReleaseStock && window.ReleaseStock.countsAsPicked(window.ReleaseStock.factsFromRow(rowData)))
        ? await window.ReleaseStock.snapshot([rowData[4]])
        : null;

    // --- YARD STOCK CLEANUP ---
    // When deleting a COMPLETE "Move to Yard" order, auto-delete the yard entry too.
    // origin_release in yard_stock stores the ORDER NUMBER of the trip that moved the container.
    const orderNoForDel    = rowData[5] || '---';
    const containerNoForDel = (rowData[3] || '').trim().toUpperCase();
    const wasToYardForDel   = !!rowData[62];
    if (opts.cleanupCalendarYardEntry && wasToYardForDel && orderNoForDel !== '---') {
        console.log(`Auto-deleting Yard entry for deleted order: ${orderNoForDel} / ${containerNoForDel}`);
        // Use origin_release + container_no — more reliable than the old notes-pattern search
        const yardDelQuery = containerNoForDel
            ? db.from('yard_stock').delete()
                .eq('origin_release', orderNoForDel)
                .eq('container_no', containerNoForDel)
            : db.from('yard_stock').delete()
                .eq('origin_release', orderNoForDel);
        const { error: yardDelErr } = await yardDelQuery;
        if (yardDelErr) console.error('Error auto-deleting yard entry:', yardDelErr);
    }

    // --- RENTALS CLEANUP ---
    if (opts.softDeleteRentals && orderNoForDel !== '---') {
        const rentalsToDelete = filterRentalsForCalendarOrder(rowData, window.currentRentals || []);
        if (rentalsToDelete.length > 0) {
            for (const r of rentalsToDelete) {
                await db.from('rentals').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('id', r.id);
                if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Rental ID: ${r.id}`);
                window.currentRentals = (window.currentRentals || []).filter(curr => curr.id !== r.id);
            }
            if (typeof window.renderRentalsTable === 'function') {
                window.renderRentalsTable();
            }
        } else if (window.db) {
            const rentalsDelQuery = containerNoForDel
                ? db.from('rentals').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('release_no', orderNoForDel).eq('container_no', containerNoForDel)
                : db.from('rentals').update({ is_deleted: true, deleted_at: new Date().toISOString(), deleted_by: window.userEmail }).eq('release_no', orderNoForDel);
            await rentalsDelQuery;
            if (window.logActivity) window.logActivity("DELETED_RECORD", `[${new Date().toLocaleString()}] Eliminó Rental Fallback. Order: ${orderNoForDel}, Cont: ${containerNoForDel}`);
        }
    }


    // Revert sourced yard item back to AVAILABLE on deletion
    const containerSourceForDel = rowData[58] || 'RELEASE';
    const yardItemIdForDel = rowData[59];
    const isYardSourceForDel = containerSourceForDel === 'YARD' || containerSourceForDel === 'STORAGE';
    if (opts.revertYardSourceItem && wasFinalized && isYardSourceForDel && yardItemIdForDel) {
        console.log(`Reverting yard item status for deleted order: ${yardItemIdForDel}`);
        const { data: yardItem } = await db.from('yard_stock').select('notes, lifts').eq('id', yardItemIdForDel).single();
        if (yardItem) {
            let notes = yardItem.notes || '';
            notes = notes.replace(/\[ExitDate:\s*[\d\-]+\]/g, '').trim().replace(/\s+/g, ' ');
            const newLifts = Math.max(1, (yardItem.lifts || 2) - 1);
            await db.from('yard_stock').update({ status: 'AVAILABLE', notes: notes, exit_date: null, lifts: newLifts, order_out: null }).eq('id', yardItemIdForDel);
            if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(yardItemIdForDel, 'AVAILABLE', notes, null, newLifts, null);
        } else {
            await db.from('yard_stock').update({ status: 'AVAILABLE', exit_date: null, lifts: 1, order_out: null }).eq('id', yardItemIdForDel);
            if (typeof window.updateLocalYardStatus === 'function') window.updateLocalYardStatus(yardItemIdForDel, 'AVAILABLE', undefined, null, 1, null);
        }
    }

    if (typeof window.loadYardData === 'function') await window.loadYardData(true);

    const extraMoveIds = [];
    if (typeof window.getMoveFamily === 'function' && !window.isFollowOnTrip(rowData)) {
        const fam = window.getMoveFamily(rowData[0]);
        (fam.moves || []).forEach(m => {
            if (m[0] && m[0] !== rowData[0]) extraMoveIds.push(m[0]);
        });
    }

    await deleteTrip(rowData[0]); // This is trip_id
    for (const mid of extraMoveIds) {
        try { await deleteTrip(mid); } catch (e) { console.warn('Could not delete linked move', mid, e); }
    }

    if (stockBefore) {
        const stockNotices = await window.ReleaseStock.apply(stockBefore);
        if (stockNotices.length) window.showAppNotice(stockNotices.join(' '), 'warning');
        if (window.loadReleasesData) await window.loadReleasesData(false);
    }

    const idsGone = new Set([rowData[0], ...extraMoveIds]);
    const idsGoneStr = new Set([...idsGone].map(id => String(id)));
    // Remove from local cache
    if (window.currentTrips) {
        window.currentTrips = window.currentTrips.filter(t => !idsGone.has(t[0]) && !idsGoneStr.has(String(t[0])));
    }
    if (window.allTripsUnfiltered) {
        window.allTripsUnfiltered = window.allTripsUnfiltered.filter(t => !idsGone.has(t[0]) && !idsGoneStr.has(String(t[0])));
    }
    if (window.releaseHoldTrips) {
        window.releaseHoldTrips = window.releaseHoldTrips.filter(t => !idsGoneStr.has(String(t && t[0])));
    }
    if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();

    if (!skipAlertAndReload) {
        alert("Viaje eliminado");
        await loadTableData(window.currentTrips);
        if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();
    }
};

window.deleteSelectedOrders = async function() {
    const role = (window.currentUserRole || '').toLowerCase().trim();
    if (role !== 'admin') {
        alert("Only administrators can delete records.");
        return;
    }
    
    if (!window.selectedTripIds || window.selectedTripIds.length === 0) return;
    
    let deletedCount = 0;
    try {
        for (const tripId of window.selectedTripIds) {
            const rowData = window.currentTrips.find(t => t[0] === tripId);
            if (rowData) {
                const ok = await window.confirmAndDeleteOrder(rowData, true);
                if (!ok) break;
                deletedCount++;
            }
        }
        
        window.selectedTripIds = [];
        if (window.toggleDeleteSelectedBtn) window.toggleDeleteSelectedBtn();
        if (window.resetForm) window.resetForm(); // clear form too if it was editing
        
        alert(`${deletedCount} viaje(s) eliminado(s)`);
        await loadTableData(window.currentTrips);
        if (typeof window.updateReleaseDatalist === 'function') window.updateReleaseDatalist();
    } catch (err) {
        console.error("Error during batch deletion:", err);
        alert("Error al borrar: " + err.message);
    }
};

window.openCalendarPdfModal = function() {
    const table = document.getElementById('logistics-table');
    if (!table) return alert('No table found');
    
    const ths = table.querySelectorAll('thead th');
    if (ths.length === 0) return;
    
    let modalHtml = `
        <div id="calendar-pdf-modal" style="position:fixed; top:0; left:0; width:100%; height:100%; background:rgba(15,23,42,0.8); display:flex; align-items:center; justify-content:center; z-index:99999; font-family:'Outfit',sans-serif;">
            <div style="background:white; border-radius:16px; padding:30px; width:450px; max-width:90vw; box-shadow:0 25px 50px -12px rgba(0,0,0,0.25);">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:20px; border-bottom:1px solid #e2e8f0; padding-bottom:15px;">
                    <h2 style="margin:0; font-size:1.5rem; color:#0f172a; font-weight:800;">Export Table to PDF</h2>
                    <button onclick="document.getElementById('calendar-pdf-modal').remove()" style="background:transparent; border:none; font-size:1.5rem; cursor:pointer; color:#64748b;">&times;</button>
                </div>
                <p style="margin-top:0; color:#475569; font-size:0.9rem;">Select the columns you want to include in the PDF:</p>
                <div style="max-height:300px; overflow-y:auto; margin-bottom:20px; border:1px solid #e2e8f0; border-radius:8px; padding:10px;">
    `;
    
    Array.from(ths).forEach((th, index) => {
        const colName = th.innerText.trim();
        if(!colName) return; 
        
        modalHtml += `
            <label style="display:flex; align-items:center; gap:10px; margin-bottom:8px; cursor:pointer; font-size:0.9rem; color:#1e293b;">
                <input type="checkbox" class="pdf-col-checkbox" value="${index}" style="width:16px; height:16px; accent-color:#0ea5e9; cursor:pointer;">
                ${colName}
            </label>
        `;
    });
    
    modalHtml += `
                </div>
                <div style="display:flex; justify-content:flex-end; gap:10px;">
                    <button onclick="document.getElementById('calendar-pdf-modal').remove()" style="padding:10px 20px; border-radius:8px; border:none; background:#f1f5f9; color:#475569; font-weight:700; cursor:pointer;">Cancel</button>
                    <button onclick="window.generateCalendarPdfFromModal()" style="padding:10px 20px; border-radius:8px; border:none; background:linear-gradient(135deg, #2563eb, #1d4ed8); color:white; font-weight:800; cursor:pointer; box-shadow:0 4px 12px rgba(37,99,235,0.3);">
                        <i class="fas fa-file-pdf"></i> Generate PDF
                    </button>
                </div>
            </div>
        </div>
    `;
    
    document.body.insertAdjacentHTML('beforeend', modalHtml);
};

window.generateCalendarPdfFromModal = function() {
    const checkboxes = document.querySelectorAll('.pdf-col-checkbox');
    const selectedIndices = Array.from(checkboxes).filter(cb => cb.checked).map(cb => parseInt(cb.value));
    
    if (selectedIndices.length === 0) {
        return alert("Please select at least one column.");
    }
    
    const table = document.getElementById('logistics-table');
    const ths = table.querySelectorAll('thead th');
    const head = [selectedIndices.map(idx => ths[idx].innerText.trim())];
    
    const trs = table.querySelectorAll('tbody tr');
    const body = [];
    
    trs.forEach(tr => {
        if (tr.style.display === 'none') return;
        const tds = tr.querySelectorAll('td, th');
        
        if (tds.length === 1 && tds[0].colSpan > 1) {
             const content = tds[0].innerText.trim();
             body.push([{ content: content, colSpan: selectedIndices.length, styles: { fontStyle: 'bold', fillColor: [226, 232, 240] } }]);
             return;
        }

        const rowData = [];
        if (tds.length >= Math.max(...selectedIndices)) {
            selectedIndices.forEach(idx => {
                if (tds[idx]) {
                    rowData.push(tds[idx].innerText.trim());
                } else {
                    rowData.push("");
                }
            });
            if (rowData.some(cell => cell !== "")) {
                 body.push(rowData);
            }
        }
    });
    
    const { jsPDF } = window.jspdf;
    const orientation = selectedIndices.length > 8 ? 'l' : 'p';
    const doc = new jsPDF(orientation, 'pt', 'a4');
    
    doc.text("Logistics Calendar Report", 40, 40);
    
    doc.autoTable({
        head: head,
        body: body,
        startY: 60,
        styles: { fontSize: 8, cellPadding: 3, textColor: [0, 0, 0] },
        headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
        theme: 'grid'
    });
    
    doc.save('Calendar_Report.pdf');
    document.getElementById('calendar-pdf-modal').remove();
};

window.refreshCalendarModule = async function () {
    await window.withRefreshButton('btn-refresh-calendar', async () => {
        if (typeof window.loadTableData === 'function') {
            await window.loadTableData(null, true);
        }
        if (typeof window.whenCalendarLoadIdle === 'function') {
            await window.whenCalendarLoadIdle();
        }
    }, 'calendar');
};
