import { db } from './firebase.js';
import { collection, addDoc, getDocs, serverTimestamp } from 'firebase/firestore';
import { initNav } from './nav.js';
import { iconCheckCircle, iconAlertTriangle } from './icons.js';
import { DEFAULT_POPULAR_PACKAGES } from './lib/catering-catalog-data.js';
import './catering-builder.js';
import { openPackageBuilder } from './catering-builder.js';
import Swiper from 'swiper';
import { Navigation, Pagination, Keyboard, A11y, Autoplay } from 'swiper/modules';
import 'swiper/css';
import 'swiper/css/navigation';
import 'swiper/css/pagination';

function escapeHtml(str) {
  if (str == null) return '';
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// Init mobile nav
initNav();

// Initialize and dynamically render popular catering packages from Firestore with fallback
export async function initPopularCateringPackages() {
  const container = document.getElementById('popular-packages-grid');
  if (!container) return;

  let packages = [...DEFAULT_POPULAR_PACKAGES];

  try {
    const snap = await getDocs(collection(db, 'catering_packages'));
    if (!snap.empty) {
      const live = [];
      snap.forEach(d => {
        const data = d.data();
        if (data.active !== false) {
          live.push({ id: d.id, ...data });
        }
      });
      if (live.length > 0) {
        live.sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0));
        packages = live;
      }
    }
  } catch (err) {
    console.warn('Using default popular packages:', err);
  }

  // Render cards
  container.innerHTML = packages.map(pkg => {
    const isPopular = pkg.isPopular === true;
    const badgeText = escapeHtml(pkg.popularBadgeText || (isPopular ? 'Most Popular' : ''));
    const itemsList = Array.isArray(pkg.items) 
      ? pkg.items 
      : (typeof pkg.items === 'string' ? pkg.items.split('\n').filter(Boolean) : []);
    const defaultGuests = Number(pkg.defaultGuests) || 25;
    const pricePerGuest = Number(pkg.pricePerGuest) || 20;
    const btnText = escapeHtml(pkg.buttonText || `Select ${pkg.title}`);

    return `
      <div style="background: var(--surface); border: ${isPopular ? '2px solid var(--accent)' : '1px solid var(--border)'}; border-radius: 8px; padding: 24px; display: flex; flex-direction: column; justify-content: space-between; position: relative;">
        ${isPopular ? `
          <div style="position: absolute; top: -12px; left: 50%; transform: translateX(-50%); background: var(--accent); color: #fff; font-family: 'Bricolage Grotesque', sans-serif; font-size: 11px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase; padding: 3px 12px; border-radius: 99px;">
            ${badgeText}
          </div>
        ` : ''}
        <div>
          <div style="display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px; ${isPopular ? 'margin-top: 4px;' : ''}">
            <h3 style="font-size: 20px; font-weight: 700; color: #fff; margin: 0;">${escapeHtml(pkg.title)}</h3>
            <span style="font-family: 'Bricolage Grotesque', sans-serif; font-size: 20px; font-weight: 700; color: var(--accent);">$${pricePerGuest} <small style="font-size: 12px; color: var(--gray); font-weight: normal;">/ guest</small></span>
          </div>
          <p style="font-size: 13px; color: var(--gray); margin-bottom: 16px;">${escapeHtml(pkg.description || '')}</p>
          <ul style="font-size: 13px; color: #ccc; padding-left: 18px; margin-bottom: 24px; line-height: 1.8;">
            ${itemsList.map(it => `<li>${escapeHtml(it.trim())}</li>`).join('')}
          </ul>
        </div>
        <button type="button" class="btn-primary" onclick="window.selectCateringPreset('${escapeHtml(pkg.title).replace(/'/g, "\\'")}', ${defaultGuests}, ${pricePerGuest})" style="width: 100%; justify-content: center; padding: 12px; font-size: 14px;">
          ${btnText}
        </button>
      </div>
    `;
  }).join('');

  // Dynamically update schema if OfferCatalog is present
  const schemaEl = document.getElementById('catering-service-schema');
  if (schemaEl) {
    try {
      const schemaData = JSON.parse(schemaEl.textContent);
      if (schemaData && schemaData.hasOfferCatalog) {
        schemaData.hasOfferCatalog.itemListElement = packages.map(pkg => ({
          '@type': 'Offer',
          'name': pkg.title,
          'description': `${pkg.description || ''} Includes: ${(Array.isArray(pkg.items) ? pkg.items : []).join(', ')}`,
          'price': String(Number(pkg.pricePerGuest) || 0) + '.00',
          'priceCurrency': 'USD',
          'priceSpecification': {
            '@type': 'UnitPriceSpecification',
            'price': String(Number(pkg.pricePerGuest) || 0) + '.00',
            'priceCurrency': 'USD',
            'unitText': 'guest'
          }
        }));
        schemaEl.textContent = JSON.stringify(schemaData, null, 2);
      }
    } catch (e) {
      console.warn('Schema sync notice:', e);
    }
  }
}

// Call on startup
initPopularCateringPackages();

// Set tomorrow as min date on event date picker
const catDateInput = document.getElementById('cat-date');
if (catDateInput) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().split('T')[0];
  catDateInput.min = tomorrow;
}

// Check URL Path, Hash or Query to auto-open Package Builder
if (window.location.pathname.includes('/catering/build') || window.location.hash === '#builder' || window.location.hash === '#build' || window.location.search.includes('build=true')) {
  setTimeout(() => {
    openPackageBuilder();
  }, 150);
}

// Auto-Quote Calculator & Dynamic Range
const guestInput = document.getElementById('cat-guests');
const quoteDisplay = document.getElementById('cat-quote-display');
const quoteAmount = document.getElementById('cat-quote-amount');

export function updateQuoteEstimate(guestCount) {
  const guests = parseInt(guestCount, 10) || 0;
  if (guests >= 15) {
    const low = Math.round(guests * 18);
    const high = Math.round(guests * 24);
    if (quoteAmount) {
      quoteAmount.textContent = `$${low.toLocaleString()} – $${high.toLocaleString()}`;
    }
    if (quoteDisplay) quoteDisplay.style.display = 'block';
  } else if (guests > 0) {
    if (quoteAmount) {
      quoteAmount.textContent = `$${(guests * 18).toLocaleString()} (Min. 15 recommended)`;
    }
    if (quoteDisplay) quoteDisplay.style.display = 'block';
  } else {
    if (quoteDisplay) quoteDisplay.style.display = 'none';
  }
}

if (guestInput) {
  guestInput.addEventListener('input', (e) => {
    updateQuoteEstimate(e.target.value);
  });
}

// 1-Tap Form Guest Selector Pills
window.selectFormGuestPill = (btn, count) => {
  if (guestInput) {
    guestInput.value = count;
    updateQuoteEstimate(count);
  }
  const pills = document.querySelectorAll('#cat-guest-pills button');
  pills.forEach(p => {
    p.classList.remove('btn-primary');
    p.classList.add('btn-outline');
    p.style.background = 'transparent';
    p.style.color = '#fff';
    p.style.borderColor = 'var(--border)';
  });
  if (btn) {
    btn.classList.remove('btn-outline');
    btn.classList.add('btn-primary');
    btn.style.background = 'var(--accent)';
    btn.style.color = '#fff';
    btn.style.borderColor = 'var(--accent)';
  }
};

// Event Type Quick Tag Selector
window.selectEventTypePill = (btn, typeName) => {
  const detailsEl = document.getElementById('cat-details');
  if (detailsEl) {
    let current = detailsEl.value.trim();
    // Remove previous event tags if any
    current = current.replace(/\[Event:\s*[^\]]+\]\s*/gi, '').trim();
    detailsEl.value = `[Event: ${typeName}] ${current}`.trim();
  }
  const pills = document.querySelectorAll('#cat-event-pills button');
  pills.forEach(p => {
    p.classList.remove('btn-primary');
    p.classList.add('btn-outline');
    p.style.background = 'transparent';
    p.style.color = '#fff';
    p.style.borderColor = 'var(--border)';
  });
  if (btn) {
    btn.classList.remove('btn-outline');
    btn.classList.add('btn-primary');
    btn.style.background = 'var(--accent)';
    btn.style.color = '#fff';
    btn.style.borderColor = 'var(--accent)';
  }
};

// 1-Click Preset Package Selector
window.selectCateringPreset = (packageName, guestCount, pricePerGuest) => {
  if (guestInput) {
    guestInput.value = guestCount;
    updateQuoteEstimate(guestCount);
  }
  const detailsEl = document.getElementById('cat-details');
  if (detailsEl) {
    let current = detailsEl.value.trim();
    current = current.replace(/\[Selected Package:\s*[^\]]+\]\s*/gi, '').trim();
    detailsEl.value = `[Selected Package: ${packageName} (~$${pricePerGuest}/guest)] ${current}`.trim();
  }
  const formSection = document.getElementById('catering-form-section');
  if (formSection) {
    formSection.scrollIntoView({ behavior: 'smooth' });
  }
  // Focus the name field
  const nameEl = document.getElementById('cat-name');
  if (nameEl) {
    setTimeout(() => nameEl.focus(), 500);
  }
};

// Catering Form Logic
const cateringForm = document.getElementById('catering-form');
const catStatus = document.getElementById('cat-status');
const catSubmitBtn = document.getElementById('cat-submit-btn');

if (cateringForm) {
  cateringForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const name = document.getElementById('cat-name').value.trim();
    const email = document.getElementById('cat-email').value.trim();
    const phone = document.getElementById('cat-phone').value.trim();
    const date = document.getElementById('cat-date').value;
    const guests = document.getElementById('cat-guests').value;
    const details = document.getElementById('cat-details').value.trim();
    const consent = document.getElementById('cat-consent')?.checked;

    if (!consent) {
      alert('Please agree to the Terms of Service and Privacy Policy to submit your quote request.');
      return;
    }

    // Phone validation (min 10 digits)
    const digitsOnly = phone.replace(/\D/g, '');
    if (digitsOnly.length < 10) {
      alert('Please enter a valid 10-digit phone number so our catering manager can reach you.');
      return;
    }

    // Button loading state
    catSubmitBtn.disabled = true;
    const origText = catSubmitBtn.textContent;
    catSubmitBtn.textContent = 'Submitting Your Request...';

    try {
      const docRef = await addDoc(collection(db, 'catering_inquiries'), {
        name,
        email,
        phone,
        date,
        guests: parseInt(guests, 10) || guests,
        details,
        status: 'new',
        createdAt: serverTimestamp(),
        source: 'catering_landing_page'
      });

      const refNumber = `BA-INQ-${docRef.id.slice(0, 6).toUpperCase()}`;

      // Show high-trust permanent confirmation card
      catStatus.style.display = 'block';
      catStatus.innerHTML = `
        <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid rgba(34, 197, 94, 0.3); padding-bottom: 12px; margin-bottom: 12px;">
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: #22c55e;"></span>
            <strong style="color: #4ade80; font-size: 15px; text-transform: uppercase; font-family: 'Bricolage Grotesque', sans-serif; letter-spacing: 1px;">Quote Request Confirmed</strong>
          </div>
          <span style="font-family: monospace; font-size: 13px; font-weight: 700; color: #4ade80;">#${refNumber}</span>
        </div>
        <p style="font-size: 14px; color: #fff; margin: 0 0 10px; line-height: 1.5;">
          Thank you, <strong>${escapeHtml(name)}</strong>! We have received your catering inquiry for <strong>${escapeHtml(String(guests))} guests</strong> on <strong>${escapeHtml(date)}</strong>.
        </p>
        <p style="font-size: 13px; color: #ccc; margin: 0 0 14px; line-height: 1.5;">
          Our catering manager will review your date and contact you at <strong>${escapeHtml(phone)}</strong> within <strong>2 hours</strong> with a full proposal.
        </p>
        <div style="display: flex; gap: 10px; flex-wrap: wrap; align-items: center; justify-content: space-between; border-top: 1px solid rgba(255,255,255,0.1); padding-top: 12px;">
          <span style="font-size: 12px; color: var(--gray);">Questions or urgent order?</span>
          <a href="tel:+13239211646" class="btn-outline" style="padding: 8px 16px; font-size: 12px; text-decoration: none; border-color: #22c55e; color: #4ade80; font-weight: 700;">Call (323) 921-1646</a>
        </div>
      `;

      // Hide inputs and scroll confirmation into view
      cateringForm.reset();
      catStatus.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    } catch (err) {
      console.error('Catering form error:', err);
      catStatus.style.display = 'block';
      catStatus.style.background = 'rgba(255,69,0,0.1)';
      catStatus.style.borderColor = 'var(--accent)';
      catStatus.innerHTML = `
        <div style="color: var(--accent); font-weight: 700; margin-bottom: 6px;">Something went wrong submitting your request.</div>
        <div style="font-size: 13px; color: #fff;">Please call our kitchen directly at <a href="tel:+13239211646" style="color: #fff; text-decoration: underline; font-weight: bold;">(323) 921-1646</a> and we will take your catering details immediately.</div>
      `;
    } finally {
      catSubmitBtn.disabled = false;
      catSubmitBtn.textContent = origText;
    }
  });
}

// Initialize 3D Curved Arc Fan Carousel (Matching Reference Design)
export function initCateringServicesSwiper() {
  const swiperEl = document.querySelector('.catering-swiper');
  if (!swiperEl) return;

  function updateArc(swiper) {
    const isMobile = window.innerWidth < 640;
    const isSmallMobile = window.innerWidth < 380;
    
    // Gentle, graceful arc angles (matching reference image)
    const rotFactor = isSmallMobile ? 4.5 : (isMobile ? 5.5 : 7.0);
    const yDrop = isSmallMobile ? 12 : (isMobile ? 18 : 26);
    const scaleFactor = isMobile ? 0.05 : 0.04;

    swiper.slides.forEach(slide => {
      const p = slide.progress;
      if (typeof p !== 'number' || isNaN(p)) return;

      const absP = Math.abs(p);
      const rotateZ = p * rotFactor;
      const translateY = Math.pow(absP, 1.2) * yDrop;
      const scale = Math.max(1 - absP * scaleFactor, 0.82);
      const zIndex = Math.round(100 - absP * 10);

      slide.style.transform = `translate3d(0, ${translateY}px, 0) rotateZ(${rotateZ}deg) scale(${scale})`;
      slide.style.zIndex = zIndex;
      slide.style.transformOrigin = 'center 85%';

      const card = slide.querySelector('.arc-service-card');
      if (card) {
        if (absP < 0.35) {
          card.classList.add('is-center');
          slide.style.opacity = '1';
        } else {
          card.classList.remove('is-center');
          // Dim inactive slides to focus on center card (like reference image)
          const dim = Math.max(0.45, 1 - absP * 0.38);
          slide.style.opacity = `${dim}`;
        }
      }
    });
  }

  new Swiper('.catering-swiper', {
    modules: [Navigation, Pagination, Keyboard, A11y, Autoplay],
    slidesPerView: 'auto',
    centeredSlides: true,
    loop: true,
    slideToClickedSlide: true,
    grabCursor: true,
    speed: 650,
    watchSlidesProgress: true,
    spaceBetween: 32,
    keyboard: {
      enabled: true,
      onlyInViewport: true,
    },
    autoplay: {
      delay: 5000,
      disableOnInteraction: false,
      pauseOnMouseEnter: true,
    },
    navigation: {
      nextEl: '.swiper-btn-next',
      prevEl: '.swiper-btn-prev',
    },
    pagination: {
      el: '.catering-pagination-dots',
      clickable: true,
      bulletClass: 'cat-bullet',
      bulletActiveClass: 'cat-bullet-active',
      renderBullet: function (index, className) {
        return `<button class="${className}" aria-label="Go to service slide ${index + 1}"></button>`;
      },
    },
    breakpoints: {
      320: {
        spaceBetween: 16,
      },
      640: {
        spaceBetween: 24,
      },
      1024: {
        spaceBetween: 36,
      },
    },
    on: {
      init(swiper) {
        updateArc(swiper);
      },
      progress(swiper) {
        updateArc(swiper);
      },
      setTransition(swiper, duration) {
        swiper.slides.forEach(slide => {
          slide.style.transition = `transform ${duration}ms cubic-bezier(0.16, 1, 0.3, 1), opacity ${duration}ms ease`;
        });
      },
      resize(swiper) {
        updateArc(swiper);
      }
    },
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initCateringServicesSwiper);
} else {
  initCateringServicesSwiper();
}

