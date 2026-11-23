import { app } from './firebase.js';
import { getFunctions, httpsCallable } from 'firebase/functions';
import './lib/button-utils.js';

const functions = getFunctions(app);

const SQUARE_APP_ID = import.meta.env.VITE_SQUARE_APP_ID;
const SQUARE_LOCATION_ID = import.meta.env.VITE_SQUARE_LOCATION_ID;

let activeAgreement = null;
let activeToken = null;
let activeAgreementNumber = null;
let selectedPaymentMethod = 'card'; // 'card' or 'cash'

// Square SDK instances
let squarePayments = null;
let squareCard = null;
let googlePayInstance = null;
let applePayInstance = null;

// Signature canvas state
let canvas = null;
let ctx = null;
let isDrawing = false;
let hasSignature = false;
let lastX = 0;
let lastY = 0;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatCurrency(amt) {
  const num = typeof amt === 'number' ? amt : parseFloat(amt) || 0;
  return '$' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatDate(dateStr) {
  if (!dateStr) return 'Date TBD';
  try {
    const [y, m, d] = dateStr.split('-');
    if (y && m && d) {
      const date = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
      return date.toLocaleDateString('en-US', { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
    }
    return dateStr;
  } catch (e) {
    return dateStr;
  }
}

/**
 * Ensures Square Web Payments SDK is loaded before initializing
 */
async function ensureSquareLoaded() {
  if (window.Square) return window.Square;
  return new Promise((resolve, reject) => {
    let script = document.getElementById('square-sdk-script');
    if (!script) {
      script = document.createElement('script');
      script.id = 'square-sdk-script';
      script.src = 'https://web.squarecdn.com/v1/square.js';
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener('load', () => resolve(window.Square));
    script.addEventListener('error', () => reject(new Error('Failed to load Square Payments SDK.')));
  });
}

/**
 * Initialize HTML5 Canvas Signature Pad
 */
function initSignaturePad() {
  canvas = document.getElementById('sig-canvas');
  if (!canvas) return;
  ctx = canvas.getContext('2d');

  // Resize canvas to its display size taking devicePixelRatio into account
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#FFFFFF';
  }

  resizeCanvas();
  window.addEventListener('resize', () => {
    if (!hasSignature) resizeCanvas();
  });

  const getPos = (e) => {
    const rect = canvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top
    };
  };

  const startDrawing = (e) => {
    e.preventDefault();
    isDrawing = true;
    const pos = getPos(e);
    lastX = pos.x;
    lastY = pos.y;
    document.getElementById('sig-watermark').style.display = 'none';
    document.getElementById('sig-pad-box').classList.add('active');
  };

  const draw = (e) => {
    if (!isDrawing) return;
    e.preventDefault();
    const pos = getPos(e);
    ctx.beginPath();
    ctx.moveTo(lastX, lastY);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
    lastX = pos.x;
    lastY = pos.y;
    hasSignature = true;
    document.getElementById('sig-status').textContent = 'Signature Drawn ✓';
    document.getElementById('sig-status').style.color = '#4ade80';
  };

  const stopDrawing = (e) => {
    if (isDrawing) {
      isDrawing = false;
    }
  };

  // Pointer & Touch Events
  canvas.addEventListener('pointerdown', startDrawing);
  canvas.addEventListener('pointermove', draw);
  canvas.addEventListener('pointerup', stopDrawing);
  canvas.addEventListener('pointercancel', stopDrawing);

  canvas.addEventListener('touchstart', startDrawing, { passive: false });
  canvas.addEventListener('touchmove', draw, { passive: false });
  canvas.addEventListener('touchend', stopDrawing, { passive: false });

  // Clear button
  document.getElementById('btn-clear-sig')?.addEventListener('click', () => {
    const rect = canvas.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);
    hasSignature = false;
    document.getElementById('sig-watermark').style.display = 'block';
    document.getElementById('sig-status').textContent = 'Signature Required';
    document.getElementById('sig-status').style.color = 'var(--text-dim)';
    document.getElementById('sig-pad-box').classList.remove('active');
  });
}

/**
 * Setup Allergy Checkbox Interactions
 */
function initAllergyCheckboxes() {
  const noneCheck = document.getElementById('allergy-none');
  const otherChecks = document.querySelectorAll('input[name="allergy"]');

  if (noneCheck) {
    noneCheck.addEventListener('change', () => {
      if (noneCheck.checked) {
        noneCheck.closest('.allergy-pill').classList.add('selected');
        otherChecks.forEach(cb => {
          cb.checked = false;
          cb.closest('.allergy-pill').classList.remove('selected');
        });
      } else {
        noneCheck.closest('.allergy-pill').classList.remove('selected');
      }
    });
  }

  otherChecks.forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) {
        cb.closest('.allergy-pill').classList.add('selected');
        if (noneCheck) {
          noneCheck.checked = false;
          noneCheck.closest('.allergy-pill').classList.remove('selected');
        }
      } else {
        cb.closest('.allergy-pill').classList.remove('selected');
      }
    });
  });
}

/**
 * Load Agreement Data from Cloud Function lookupCateringWaiver
 */
async function loadAgreementData(agreementNumber, token = '', phone = '') {
  const loadingEl = document.getElementById('waiver-loading');
  const lookupEl = document.getElementById('waiver-lookup');
  const contentEl = document.getElementById('waiver-content');
  const receiptEl = document.getElementById('waiver-confirmed-receipt');

  if (loadingEl) loadingEl.style.display = 'block';
  if (lookupEl) lookupEl.style.display = 'none';
  if (contentEl) contentEl.style.display = 'none';
  if (receiptEl) receiptEl.style.display = 'none';

  try {
    const lookupFn = httpsCallable(functions, 'lookupCateringWaiver');
    const res = await lookupFn({
      agreementNumber: agreementNumber.trim(),
      token: token.trim(),
      phone: phone.trim()
    });

    activeAgreement = res.data;
    activeAgreementNumber = activeAgreement.agreementNumber;
    activeToken = token.trim();

    if (loadingEl) loadingEl.style.display = 'none';

    // If agreement is already signed, display confirmed receipt
    const isSigned = !!(activeAgreement.legalProof && activeAgreement.legalProof.signatureDataUrl);
    if (isSigned) {
      renderConfirmedReceipt(activeAgreement);
      return;
    }

    renderWaiverForm(activeAgreement);
  } catch (err) {
    console.error('Error looking up catering waiver:', err);
    if (loadingEl) loadingEl.style.display = 'none';
    if (lookupEl) {
      lookupEl.style.display = 'block';
      const errEl = document.getElementById('manual-lookup-err');
      if (errEl) {
        errEl.textContent = err.message || 'Agreement proposal not found. Please verify the Agreement # and phone number.';
        errEl.style.display = 'block';
      }
    }
  }
}

/**
 * Render Active Waiver Form
 */
function renderWaiverForm(ag) {
  const contentEl = document.getElementById('waiver-content');
  if (!contentEl) return;
  contentEl.style.display = 'block';

  // Agreement Header
  document.getElementById('view-agreement-num').textContent = ag.agreementNumber;
  const statusEl = document.getElementById('view-status-badge');
  if (statusEl) {
    statusEl.textContent = (ag.status || 'Awaiting Signature').replace(/_/g, ' ');
  }

  // Pricing & Pre-paid Verification
  const total = ag.pricing?.estimatedTotal || 0;
  const depositPct = ag.pricing?.depositPercentage || (total > 0 ? Math.round(((ag.pricing?.depositRequired || (total * 0.3)) / total) * 100) : 30);
  const deposit = ag.pricing?.depositRequired || (total * (depositPct / 100));
  const isPrepaid = (Number(ag.pricing?.depositPaid) > 0) || ag.payment?.paymentStatus === 'paid' || ag.payment?.paymentStatus === 'deposit_paid' || (ag.status === 'deposit_paid' && !ag.legalProof);
  const prepaidAmt = Number(ag.pricing?.depositPaid) || deposit;
  const balance = ag.pricing?.balanceDue !== undefined ? ag.pricing.balanceDue : Math.max(0, total - (isPrepaid ? prepaidAmt : deposit));
  const delFee = ag.pricing?.deliveryFee !== undefined ? ag.pricing.deliveryFee : ag.event?.deliveryFee;

  document.getElementById('view-estimated-total').textContent = formatCurrency(total);
  document.getElementById('view-balance-due').textContent = formatCurrency(balance);
  document.getElementById('btn-card-amt').textContent = formatCurrency(deposit);
  document.getElementById('cash-amt-display').textContent = formatCurrency(deposit);

  const prepaidContainer = document.getElementById('path-prepaid-container');
  const unpaidSelector = document.getElementById('path-unpaid-selector');

  if (isPrepaid) {
    if (prepaidContainer) prepaidContainer.style.display = 'block';
    if (unpaidSelector) unpaidSelector.style.display = 'none';

    const prepaidAmtEl = document.getElementById('prepaid-amount-display');
    if (prepaidAmtEl) prepaidAmtEl.textContent = formatCurrency(prepaidAmt);

    const prepaidMethodEl = document.getElementById('prepaid-method-display');
    if (prepaidMethodEl) {
      const meth = ag.payment?.method || 'In Person';
      prepaidMethodEl.textContent = meth.charAt(0).toUpperCase() + meth.slice(1);
    }

    const viewDepLabel = document.getElementById('view-deposit-label');
    if (viewDepLabel) viewDepLabel.textContent = `Deposit Paid (${depositPct}%)`;

    const viewDepReq = document.getElementById('view-deposit-required');
    if (viewDepReq) {
      viewDepReq.textContent = `${formatCurrency(prepaidAmt)} (PAID)`;
      viewDepReq.style.color = '#4ade80';
    }

    const viewDepSub = document.getElementById('view-deposit-sub');
    if (viewDepSub) viewDepSub.textContent = 'Received in advance';
  } else {
    if (prepaidContainer) prepaidContainer.style.display = 'none';
    if (unpaidSelector) unpaidSelector.style.display = 'block';

    const viewDepLabel = document.getElementById('view-deposit-label');
    if (viewDepLabel) viewDepLabel.textContent = `Required ${depositPct}% Downpayment`;

    const viewDepReq = document.getElementById('view-deposit-required');
    if (viewDepReq) {
      viewDepReq.textContent = `${formatCurrency(deposit)} (${depositPct}%)`;
      viewDepReq.style.color = '';
    }

    const viewDepSub = document.getElementById('view-deposit-sub');
    if (viewDepSub) viewDepSub.textContent = 'Due to lock date';

    // Dynamic deposit labels in payment section
    const headingEl = document.getElementById('payment-card-title');
    if (headingEl) headingEl.textContent = `How Would You Like to Pay the ${depositPct}% Downpayment?`;
    const descCard = document.getElementById('tab-desc-card');
    if (descCard) descCard.textContent = `Pay ${depositPct}% deposit online now via Square Web Payments.`;
    const descCash = document.getElementById('tab-desc-cash');
    if (descCash) descCash.textContent = `Bring ${depositPct}% cash downpayment in person to 18411 Victory Blvd.`;
    const btnCardLabel = document.getElementById('btn-card-pay-label');
    if (btnCardLabel) btnCardLabel.textContent = `Sign & Pay ${depositPct}% Deposit`;
  }

  const subEl = document.getElementById('view-pricing-subbreakdown');
  if (subEl) {
    if (ag.event?.fulfillment === 'delivery') {
      const feeNum = Number(delFee) || 0;
      const foodSub = ag.pricing?.foodSubtotal !== undefined ? ag.pricing.foodSubtotal : Math.max(0, total - feeNum);
      subEl.textContent = `Food: $${foodSub.toFixed(2)} • Delivery: $${feeNum.toFixed(2)}`;
    } else {
      subEl.textContent = 'Food Subtotal (Trailer Pickup: Free)';
    }
  }

  // Event info
  const dateStr = formatDate(ag.event?.date);
  const timeStr = ag.event?.time || '05:00 PM';
  document.getElementById('view-event-datetime').textContent = `${dateStr} at ${timeStr}`;
  if (ag.event?.fulfillment === 'delivery') {
    const feeNum = Number(delFee) || 0;
    document.getElementById('view-fulfillment').textContent = feeNum > 0 ? `White-Glove Delivery ($${feeNum.toFixed(2)})` : 'White-Glove Delivery';
  } else {
    document.getElementById('view-fulfillment').textContent = 'Trailer Pickup (Free)';
  }
  document.getElementById('view-guest-count').textContent = `${ag.event?.guestCount || 20} Guests`;

  // Menu breakdown
  let menuHtml = ag.event?.menuSummary || '';
  if (ag.event?.dishes && ag.event.dishes.length > 0) {
    const listHtml = ag.event.dishes.map(d => `• ${d.quantity || 1}x ${d.name} (${d.portion || 'Party Tray'}) — $${(Number(d.unitPrice || 0) * (d.quantity || 1)).toFixed(2)}`).join('\n');
    menuHtml = (menuHtml ? menuHtml + '\n\n' : '') + listHtml;
  }
  document.getElementById('view-menu-summary').textContent = menuHtml || 'Agreed Custom Catering Feast';

  // Customer Prefills
  if (ag.client?.name) {
    document.getElementById('cust-full-name').value = ag.client.name;
    document.getElementById('sig-typed-name').value = ag.client.name;
  }
  if (ag.client?.phone) {
    document.getElementById('cust-phone').value = ag.client.phone;
  }
  if (ag.client?.email) {
    document.getElementById('cust-email').value = ag.client.email;
  }
  if (ag.client?.confirmedAddress || ag.event?.deliveryAddress) {
    document.getElementById('cust-address').value = ag.client.confirmedAddress || ag.event.deliveryAddress;
  }

  // Init canvas and Square (only if deposit needs to be collected online)
  initSignaturePad();
  if (!isPrepaid) {
    initSquarePayments(deposit);
  }
}

/**
 * Initialize Square Web Payments SDK for 30% Downpayment
 */
async function initSquarePayments(depositAmount) {
  if (!SQUARE_APP_ID || !SQUARE_LOCATION_ID) {
    console.warn('Square credentials not set.');
    return;
  }

  try {
    const Square = await ensureSquareLoaded();
    if (!Square) return;
    squarePayments = Square.payments(SQUARE_APP_ID, SQUARE_LOCATION_ID);

    // Initialize Card Element
    const cardContainer = document.getElementById('card-container');
    if (cardContainer && !squareCard) {
      cardContainer.innerHTML = '';
      squareCard = await squarePayments.card();
      await squareCard.attach('#card-container');
    }

    const paymentRequest = squarePayments.paymentRequest({
      countryCode: 'US',
      currencyCode: 'USD',
      total: {
        amount: Number(depositAmount).toFixed(2),
        label: 'Bigi Awasaana 30% Deposit'
      }
    });

    // Apple Pay (Native Web Payments SDK)
    try {
      const appleBtn = document.getElementById('apple-pay-button');
      if (appleBtn && !applePayInstance) {
        const applePay = await squarePayments.applePay(paymentRequest);
        applePayInstance = applePay;
        appleBtn.style.display = 'block';

        appleBtn.onclick = async (e) => {
          e.preventDefault();
          handleWaiverSubmission('apple_pay');
        };
      }
    } catch (aErr) {
      console.log('Apple Pay not available on this device:', aErr.message || aErr);
    }

    // Google Pay (Square Web Payments SDK)
    try {
      const gpayBtn = document.getElementById('google-pay-button');
      if (gpayBtn && !googlePayInstance) {
        const googlePay = await squarePayments.googlePay(paymentRequest);
        googlePayInstance = googlePay;
        gpayBtn.innerHTML = '';
        await googlePay.attach('#google-pay-button', {
          buttonColor: 'default',
          buttonType: 'long',
          buttonSizeMode: 'fill',
          buttonRadius: 6
        });
        gpayBtn.style.display = 'block';

        gpayBtn.onclick = async (e) => {
          e.preventDefault();
          handleWaiverSubmission('google_pay');
        };
      }
    } catch (gErr) {
      console.log('Google Pay not available on this device:', gErr.message || gErr);
    }
  } catch (err) {
    console.error('Error initializing Square Payments in waiver:', err);
  }
}

/**
 * Handle Payment Tab Switching
 */
function initPaymentTabs() {
  const cardTab = document.getElementById('tab-btn-card');
  const cashTab = document.getElementById('tab-btn-cash');
  const cardContainer = document.getElementById('path-card-container');
  const cashContainer = document.getElementById('path-cash-container');

  if (cardTab && cashTab) {
    cardTab.addEventListener('click', () => {
      selectedPaymentMethod = 'card';
      cardTab.classList.add('active');
      cashTab.classList.remove('active');
      cardContainer.style.display = 'block';
      cashContainer.style.display = 'none';
    });

    cashTab.addEventListener('click', () => {
      selectedPaymentMethod = 'cash';
      cashTab.classList.add('active');
      cardTab.classList.remove('active');
      cardContainer.style.display = 'none';
      cashContainer.style.display = 'block';
    });
  }
}

/**
 * Form Validation Helper
 */
function validateWaiverForm() {
  const name = document.getElementById('cust-full-name')?.value.trim();
  const phone = document.getElementById('cust-phone')?.value.trim();
  const email = document.getElementById('cust-email')?.value.trim();
  const address = document.getElementById('cust-address')?.value.trim();
  const termsAgreed = document.getElementById('waiver-terms-checkbox')?.checked;
  const typedName = document.getElementById('sig-typed-name')?.value.trim();

  if (!name) return { valid: false, message: 'Please enter your Full Legal Name.' };
  if (!phone) return { valid: false, message: 'Please enter your Direct Phone Number.' };
  if (!email || !email.includes('@')) return { valid: false, message: 'Please enter a valid Email Address for your receipt.' };
  if (!termsAgreed) return { valid: false, message: 'You must check the box agreeing to the catering terms and $199 cancellation penalty.' };
  if (!hasSignature) return { valid: false, message: 'Please draw your digital signature on the pad.' };
  if (!typedName) return { valid: false, message: 'Please type your legal name to verify your signature.' };

  // Collect allergies
  const allergies = [];
  document.querySelectorAll('input[name="allergy"]:checked').forEach(cb => allergies.push(cb.value));
  const customAllergy = document.getElementById('cust-allergy-notes')?.value.trim();
  if (customAllergy) allergies.push(customAllergy);
  const allergyString = allergies.length > 0 ? allergies.join(', ') : 'None Declared';

  const itemRequests = document.getElementById('cust-item-requests')?.value.trim() || '';

  return {
    valid: true,
    clientInfo: {
      fullName: name,
      phone,
      email,
      confirmedAddress: address || 'Trailer Pickup',
      allergies: allergyString,
      itemRequests,
      specialInstructions: document.getElementById('cust-setup-notes')?.value.trim() || ''
    }
  };
}

/**
 * Handle Waiver Submission
 */
async function handleWaiverSubmission(methodOverride = null) {
  const method = methodOverride || selectedPaymentMethod;
  const errEl = document.getElementById('waiver-submit-error');
  if (errEl) errEl.style.display = 'none';

  const validation = validateWaiverForm();
  if (!validation.valid) {
    if (errEl) {
      errEl.textContent = validation.message;
      errEl.style.display = 'block';
      errEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      alert(validation.message);
    }
    return;
  }

  const submitBtn = method === 'prepaid'
    ? document.getElementById('btn-submit-prepaid-agreement')
    : (method === 'cash' ? document.getElementById('btn-submit-cash-agreement') : document.getElementById('btn-submit-card-pay'));
  
  if (submitBtn) {
    window.setButtonLoading(submitBtn, true, 'Processing Signature & Booking...');
  }

  try {
    const signatureDataUrl = canvas.toDataURL('image/png');

    // 1. If Card or Wallet, tokenize IMMEDIATELY inside the user click event loop (crucial for Apple Pay on Safari/iOS)
    let sourceId = null;
    let verificationToken = null;

    if (method !== 'cash' && method !== 'prepaid') {
      if (method === 'apple_pay') {
        if (!applePayInstance) throw new Error('Apple Pay is not initialized on this device.');
        const tokenResult = await applePayInstance.tokenize();
        if (tokenResult.status !== 'OK') {
          throw new Error(tokenResult.errors?.[0]?.message || 'Apple Pay authorization was cancelled or failed.');
        }
        sourceId = tokenResult.token;
      } else if (method === 'google_pay') {
        if (!googlePayInstance) throw new Error('Google Pay is not initialized on this device.');
        const tokenResult = await googlePayInstance.tokenize();
        if (tokenResult.status !== 'OK') {
          throw new Error(tokenResult.errors?.[0]?.message || 'Google Pay authorization was cancelled or failed.');
        }
        sourceId = tokenResult.token;
      } else {
        if (!squareCard) throw new Error('Square card payment form is not ready. Please refresh the page.');
        const tokenResult = await squareCard.tokenize();
        if (tokenResult.status !== 'OK') {
          throw new Error(tokenResult.errors?.[0]?.message || 'Card payment details are incomplete or invalid.');
        }
        sourceId = tokenResult.token;
      }
    }

    // 2. Record Signed Agreement in Backend
    const signFn = httpsCallable(functions, 'signCateringWaiver');
    await signFn({
      agreementNumber: activeAgreementNumber,
      token: activeToken,
      clientInfo: validation.clientInfo,
      signatureDataUrl,
      paymentMethod: method === 'prepaid' ? 'prepaid' : (method === 'cash' ? 'cash' : 'card')
    });

    // 2b. If Prepaid, render receipt immediately without additional payment
    if (method === 'prepaid') {
      const prepaidAmt = Number(activeAgreement?.pricing?.depositPaid) || Number(activeAgreement?.pricing?.depositRequired) || 0;
      renderConfirmedReceipt({
        agreementNumber: activeAgreementNumber,
        status: 'deposit_paid',
        client: validation.clientInfo,
        event: activeAgreement?.event,
        dishes: activeAgreement?.dishes,
        pricing: {
          estimatedTotal: activeAgreement?.pricing?.estimatedTotal || 0,
          depositPercentage: activeAgreement?.pricing?.depositPercentage || 30,
          depositRequired: activeAgreement?.pricing?.depositRequired || 0,
          depositPaid: prepaidAmt,
          balanceDue: activeAgreement?.pricing?.balanceDue || Math.max(0, (activeAgreement?.pricing?.estimatedTotal || 0) - prepaidAmt)
        },
        payment: activeAgreement?.payment || { method: 'prepaid', paymentStatus: 'paid' },
        legalProof: {
          signatureDataUrl,
          signedName: validation.clientInfo.fullName,
          signedAt: new Date().toISOString()
        }
      });
      return;
    }

    // 3. If Card / Wallet, charge deposit using the verified sourceId
    if (method !== 'cash') {
      const payFn = httpsCallable(functions, 'payWaiverDeposit');
      const payRes = await payFn({
        agreementNumber: activeAgreementNumber,
        token: activeToken,
        sourceId,
        verificationToken
      });

      renderConfirmedReceipt({
        agreementNumber: activeAgreementNumber,
        status: 'deposit_paid',
        client: validation.clientInfo,
        event: activeAgreement?.event,
        dishes: activeAgreement?.dishes,
        pricing: {
          estimatedTotal: activeAgreement?.pricing?.estimatedTotal || 0,
          depositPercentage: activeAgreement?.pricing?.depositPercentage || 30,
          depositRequired: activeAgreement?.pricing?.depositRequired || 0,
          depositPaid: payRes.data?.paymentReceipt?.amount || (activeAgreement?.pricing?.depositRequired || 0)
        },
        legalProof: {
          signatureDataUrl,
          signedName: validation.clientInfo.fullName,
          signedAt: new Date().toISOString()
        }
      });
      return;
    }

    // Cash path
    renderConfirmedReceipt({
      agreementNumber: activeAgreementNumber,
      status: 'signed_cash_pending',
      client: validation.clientInfo,
      event: activeAgreement?.event,
      dishes: activeAgreement?.dishes,
      pricing: {
        estimatedTotal: activeAgreement?.pricing?.estimatedTotal || 0,
        depositPercentage: activeAgreement?.pricing?.depositPercentage || 30,
        depositRequired: activeAgreement?.pricing?.depositRequired || 0
      },
      legalProof: {
        signatureDataUrl,
        signedName: validation.clientInfo.fullName,
        signedAt: new Date().toISOString()
      }
    });

  } catch (err) {
    console.error('Submission error:', err);
    if (errEl) {
      errEl.textContent = err.message || 'An error occurred while confirming your agreement. Please try again.';
      errEl.style.display = 'block';
    } else {
      alert(err.message || 'Submission error');
    }
  } finally {
    if (submitBtn) {
      window.setButtonLoading(submitBtn, false);
    }
  }
}

/**
 * Render Confirmed Legal Receipt View
 */
function renderConfirmedReceipt(data) {
  const contentEl = document.getElementById('waiver-content');
  const receiptEl = document.getElementById('waiver-confirmed-receipt');
  if (contentEl) contentEl.style.display = 'none';
  if (receiptEl) receiptEl.style.display = 'block';

  document.getElementById('receipt-num').textContent = data.agreementNumber;
  document.getElementById('receipt-signer').textContent = data.client?.name || data.client?.fullName || data.legalProof?.signedName || 'Signer';
  
  const signedDate = data.legalProof?.signedAt ? new Date(data.legalProof.signedAt) : new Date();
  document.getElementById('receipt-timestamp').textContent = signedDate.toLocaleString('en-US', {
    dateStyle: 'full',
    timeStyle: 'medium'
  });

  const eventTimeEl = document.getElementById('receipt-event-time');
  if (eventTimeEl) {
    eventTimeEl.textContent = `${data.event?.date || 'N/A'} at ${data.event?.time || '05:00 PM'}`;
  }

  const fulfillmentEl = document.getElementById('receipt-fulfillment');
  if (fulfillmentEl) {
    const isDel = data.event?.fulfillment === 'delivery';
    const addr = data.client?.confirmedAddress || data.event?.deliveryAddress || '18411 Victory Blvd (Trailer Pickup)';
    fulfillmentEl.textContent = isDel ? `White-Glove Delivery (${addr})` : `Trailer Pickup (18411 Victory Blvd, Reseda)`;
  }

  // Financial Breakdown
  const total = Number(data.pricing?.estimatedTotal) || 0;
  const depositPct = Number(data.pricing?.depositPercentage) || (total > 0 ? Math.round(((data.pricing?.depositRequired || (total * 0.3)) / total) * 100) : 30);
  const depositPaid = Number(data.pricing?.depositPaid) || 0;
  const depositRequired = Number(data.pricing?.depositRequired) || (total * (depositPct / 100));

  const totalEl = document.getElementById('receipt-total');
  if (totalEl) totalEl.textContent = `$${total.toFixed(2)}`;

  const depLabelEl = document.getElementById('receipt-deposit-label');
  const depPaidEl = document.getElementById('receipt-deposit-paid');
  const balEl = document.getElementById('receipt-balance-due');
  const methodEl = document.getElementById('receipt-payment-method');
  const payStatusEl = document.getElementById('receipt-payment-status');
  const subTitleEl = document.getElementById('receipt-subtitle');

  if (data.status === 'signed_cash_pending') {
    if (depLabelEl) depLabelEl.textContent = `Deposit Due (${depositPct}%)`;
    if (depPaidEl) {
      depPaidEl.textContent = `$${depositRequired.toFixed(2)} (Cash Pending)`;
      depPaidEl.style.color = '#facc15';
    }
    if (balEl) balEl.textContent = `$${Math.max(0, total - depositRequired).toFixed(2)}`;
    if (methodEl) methodEl.textContent = 'Cash in Person at Trailer';
    if (payStatusEl) {
      payStatusEl.textContent = `Cash Downpayment Pending ($${depositRequired.toFixed(2)})`;
      payStatusEl.style.color = '#facc15';
    }
    if (subTitleEl) {
      subTitleEl.textContent = `Agreement signed! Please bring your ${depositPct}% cash deposit ($${depositRequired.toFixed(2)}) to 18411 Victory Blvd, Reseda, CA to lock in your catering booking.`;
    }
  } else {
    const isPrepaid = (data.payment?.method && data.payment?.method !== 'card' && data.payment?.method !== 'square') || (depositPaid > 0 && data.payment?.method !== 'card');
    const paidAmt = depositPaid > 0 ? depositPaid : depositRequired;
    if (depLabelEl) depLabelEl.textContent = `Deposit Paid (${depositPct}%)`;
    if (depPaidEl) {
      depPaidEl.textContent = `${paidAmt.toFixed(2)} (PAID)`;
      depPaidEl.style.color = '#4ade80';
    }
    if (balEl) balEl.textContent = `${Math.max(0, total - paidAmt).toFixed(2)}`;

    if (isPrepaid) {
      const meth = data.payment?.method ? (data.payment.method.charAt(0).toUpperCase() + data.payment.method.slice(1)) : 'In Person';
      if (methodEl) methodEl.textContent = `In-Person (${meth})`;
      if (payStatusEl) {
        payStatusEl.textContent = `${depositPct}% Deposit Paid (${paidAmt.toFixed(2)}) — In-Person (${meth})`;
        payStatusEl.style.color = '#4ade80';
      }
      if (subTitleEl) {
        subTitleEl.textContent = `Your catering agreement has been signed and your ${depositPct}% deposit was received in advance! A digital copy of this signed agreement has been sent to your email.`;
      }
    } else {
      if (methodEl) methodEl.textContent = 'Square Card / Mobile Wallet';
      if (payStatusEl) {
        payStatusEl.textContent = `${depositPct}% Deposit Paid (${paidAmt.toFixed(2)}) via Card/Square`;
        payStatusEl.style.color = '#4ade80';
      }
      if (subTitleEl) {
        subTitleEl.textContent = `Your catering agreement has been signed and your ${depositPct}% deposit is secured! A digital copy of this signed agreement has been sent to your email.`;
      }
    }
  }

  // Declared Allergies
  const allergiesEl = document.getElementById('receipt-allergies');
  if (allergiesEl) {
    allergiesEl.textContent = data.client?.allergies || 'None Declared';
  }

  // Customer Special Item Requests (Option A)
  const reqEl = document.getElementById('receipt-item-requests');
  const reqBlock = document.getElementById('receipt-item-requests-block');
  const itemReqs = data.client?.itemRequests || '';
  if (reqEl) reqEl.textContent = itemReqs || 'None requested';
  if (reqBlock) reqBlock.style.display = itemReqs ? 'block' : 'none';

  // Agreed Dishes
  const dishesEl = document.getElementById('receipt-dishes');
  const dishesBlock = document.getElementById('receipt-dishes-block');
  let dishesText = '';
  if (Array.isArray(data.dishes) && data.dishes.length > 0) {
    dishesText = data.dishes.map(d => typeof d === 'string' ? d : `• ${d.quantity || 1}x ${d.name || ''}`).join('\n');
  } else if (data.event?.menuSummary) {
    dishesText = data.event.menuSummary;
  }
  if (dishesEl) dishesEl.textContent = dishesText || 'Standard catering arrangement';
  if (dishesBlock) dishesBlock.style.display = dishesText ? 'block' : 'none';

  // Setup Notes
  const notesEl = document.getElementById('receipt-notes');
  const notesBlock = document.getElementById('receipt-notes-block');
  const venueNotes = data.client?.notes || '';
  if (notesEl) notesEl.textContent = venueNotes || 'None';
  if (notesBlock) notesBlock.style.display = venueNotes ? 'block' : 'none';

  // Digital Signature Image
  const sigImg = document.getElementById('receipt-sig-img');
  if (sigImg && data.legalProof?.signatureDataUrl) {
    sigImg.src = data.legalProof.signatureDataUrl;
    sigImg.style.display = 'inline-block';
  }

  // Initialize Customer Self-Management controls
  setupCustomerManagementHandlers(data);
}

/**
 * Customer Catering Self-Management Controls
 */
let isCustomerMgmtBound = false;
function setupCustomerManagementHandlers(data) {
  const toggleBtn = document.getElementById('btn-toggle-edit-requests');
  const cancelBtn = document.getElementById('btn-cancel-edit-requests');
  const saveBtn = document.getElementById('btn-save-cust-requests');
  const viewMode = document.getElementById('customer-requests-view-mode');
  const editMode = document.getElementById('customer-requests-edit-mode');
  const feedbackEl = document.getElementById('cust-requests-feedback');

  if (!toggleBtn || !editMode || !viewMode) return;

  // Pre-fill edit inputs
  const currentAllergies = (data.client?.allergies || '').toLowerCase();
  const editCheckboxes = document.querySelectorAll('input[name="edit-allergy"]');
  const editNoneCb = document.getElementById('edit-allergy-none');
  const editAllergyNotes = document.getElementById('edit-cust-allergy-notes');
  const editItemReqs = document.getElementById('edit-cust-item-requests');
  const editNotes = document.getElementById('edit-cust-notes');

  let hasSelectedAllergy = false;
  editCheckboxes.forEach(cb => {
    const isChecked = currentAllergies.includes(cb.value.toLowerCase());
    cb.checked = isChecked;
    cb.closest('.allergy-pill')?.classList.toggle('selected', isChecked);
    if (isChecked) hasSelectedAllergy = true;
  });

  if (editNoneCb) {
    const isNone = !hasSelectedAllergy || currentAllergies.includes('none');
    editNoneCb.checked = isNone;
    editNoneCb.closest('.allergy-pill')?.classList.toggle('selected', isNone);
  }

  if (editItemReqs) editItemReqs.value = data.client?.itemRequests || '';
  if (editNotes) editNotes.value = data.client?.notes || '';

  if (isCustomerMgmtBound) return;
  isCustomerMgmtBound = true;

  // Toggle edit / view mode
  toggleBtn.addEventListener('click', () => {
    const isEditing = editMode.style.display !== 'none';
    editMode.style.display = isEditing ? 'none' : 'block';
    viewMode.style.display = isEditing ? 'block' : 'none';
    toggleBtn.textContent = isEditing ? 'Edit Requests' : 'Close Editor';
    if (feedbackEl) feedbackEl.style.display = 'none';
  });

  cancelBtn?.addEventListener('click', () => {
    editMode.style.display = 'none';
    viewMode.style.display = 'block';
    toggleBtn.textContent = 'Edit Requests';
    if (feedbackEl) feedbackEl.style.display = 'none';
  });

  // Edit Allergy pills change handling
  editCheckboxes.forEach(cb => {
    cb.addEventListener('change', () => {
      cb.closest('.allergy-pill')?.classList.toggle('selected', cb.checked);
      if (cb.checked && editNoneCb) {
        editNoneCb.checked = false;
        editNoneCb.closest('.allergy-pill')?.classList.remove('selected');
      }
    });
  });

  editNoneCb?.addEventListener('change', () => {
    editNoneCb.closest('.allergy-pill')?.classList.toggle('selected', editNoneCb.checked);
    if (editNoneCb.checked) {
      editCheckboxes.forEach(cb => {
        cb.checked = false;
        cb.closest('.allergy-pill')?.classList.remove('selected');
      });
      if (editAllergyNotes) editAllergyNotes.value = '';
    }
  });

  // Save changes action
  saveBtn?.addEventListener('click', async () => {
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving Changes to Kitchen...';
    if (feedbackEl) feedbackEl.style.display = 'none';

    try {
      // Collect updated allergies
      let allergiesStr = '';
      if (editNoneCb?.checked) {
        allergiesStr = 'None Declared';
      } else {
        const checkedAllergies = [];
        editCheckboxes.forEach(cb => {
          if (cb.checked) checkedAllergies.push(cb.value);
        });
        const notes = editAllergyNotes ? editAllergyNotes.value.trim() : '';
        if (notes) checkedAllergies.push(notes);
        allergiesStr = checkedAllergies.length > 0 ? checkedAllergies.join(', ') : 'None Declared';
      }

      const itemReqs = editItemReqs ? editItemReqs.value.trim() : '';
      const venueNotes = editNotes ? editNotes.value.trim() : '';

      const updateCustomerCateringRequests = httpsCallable(functions, 'updateCustomerCateringRequests');
      const res = await updateCustomerCateringRequests({
        agreementNumber: activeAgreement.agreementNumber,
        token: activeToken,
        allergies: allergiesStr,
        itemRequests: itemReqs,
        venueNotes: venueNotes
      });

      // Update in memory
      if (!activeAgreement.client) activeAgreement.client = {};
      activeAgreement.client.allergies = res.data.allergies;
      activeAgreement.client.itemRequests = res.data.itemRequests;
      activeAgreement.client.notes = res.data.venueNotes;

      // Update receipt DOM
      const allergiesEl = document.getElementById('receipt-allergies');
      if (allergiesEl) allergiesEl.textContent = res.data.allergies || 'None Declared';

      const reqEl = document.getElementById('receipt-item-requests');
      const reqBlock = document.getElementById('receipt-item-requests-block');
      if (reqEl) reqEl.textContent = res.data.itemRequests || 'None requested';
      if (reqBlock) reqBlock.style.display = res.data.itemRequests ? 'block' : 'none';

      const notesEl = document.getElementById('receipt-notes');
      const notesBlock = document.getElementById('receipt-notes-block');
      if (notesEl) notesEl.textContent = res.data.venueNotes || 'None';
      if (notesBlock) notesBlock.style.display = res.data.venueNotes ? 'block' : 'none';

      // Switch back to view mode
      editMode.style.display = 'none';
      viewMode.style.display = 'block';
      toggleBtn.textContent = 'Edit Requests';

      if (feedbackEl) {
        feedbackEl.style.display = 'block';
        feedbackEl.style.background = 'rgba(34, 197, 94, 0.12)';
        feedbackEl.style.border = '1px solid rgba(34, 197, 94, 0.3)';
        feedbackEl.style.color = '#4ade80';
        feedbackEl.innerHTML = '<strong>Changes Saved:</strong> Your catering requests &amp; dietary restrictions have been updated and forwarded to our kitchen!';
      }
    } catch (err) {
      console.error('updateCustomerCateringRequests error:', err);
      if (feedbackEl) {
        feedbackEl.style.display = 'block';
        feedbackEl.style.background = 'rgba(239, 68, 68, 0.12)';
        feedbackEl.style.border = '1px solid rgba(239, 68, 68, 0.3)';
        feedbackEl.style.color = '#f87171';
        feedbackEl.textContent = err.message || 'Failed to save changes. Please try again or call us at (323) 921-1646.';
      }
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes to Kitchen';
    }
  });
}

/**
 * Initialization on DOM Ready
 */
document.addEventListener('DOMContentLoaded', () => {
  const urlParams = new URLSearchParams(window.location.search);
  const agreementParam = urlParams.get('w') || urlParams.get('a') || urlParams.get('agreement');
  const tokenParam = urlParams.get('token') || '';

  initAllergyCheckboxes();
  initPaymentTabs();

  // Submit buttons
  document.getElementById('btn-submit-card-pay')?.addEventListener('click', () => handleWaiverSubmission('card'));
  document.getElementById('btn-submit-cash-agreement')?.addEventListener('click', () => handleWaiverSubmission('cash'));
  document.getElementById('btn-submit-prepaid-agreement')?.addEventListener('click', () => handleWaiverSubmission('prepaid'));

  // Manual lookup button
  document.getElementById('btn-manual-lookup')?.addEventListener('click', () => {
    const num = document.getElementById('manual-waiver-num')?.value.trim();
    const phone = document.getElementById('manual-waiver-phone')?.value.trim();
    if (!num) {
      alert('Please enter your Agreement #');
      return;
    }
    loadAgreementData(num, '', phone);
  });

  if (agreementParam) {
    loadAgreementData(agreementParam, tokenParam);
  } else {
    document.getElementById('waiver-loading').style.display = 'none';
    document.getElementById('waiver-lookup').style.display = 'block';
  }
});
