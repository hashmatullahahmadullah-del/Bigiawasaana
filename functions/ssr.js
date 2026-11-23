const { functions, db } = require('./shared');
const fs = require('fs');
const path = require('path');

// ─────────────────────────────────────────────────────────────────
// renderBlogPage (SSR for /blog/**)
// ─────────────────────────────────────────────────────────────────
exports.renderBlogPage = functions.https.onRequest(async (req, res) => {
  try {
    const urlParts = req.path.split('/').filter(Boolean);
    const postSlug = urlParts[urlParts.length - 1];

    if (!postSlug) {
      return res.redirect(301, '/blog');
    }

    const blogAliases = {
      'halal-smash-burger-los-angeles': '/blog/halal-smash-burger-reseda-tarzana',
      'halal-smash-burger-reseda': '/blog/halal-smash-burger-reseda-tarzana',
      '100-percent-zabiha-halal-meat-san-fernando-valley': '/blog/zabiha-halal-food-reseda-san-fernando-valley',
      'afghan-party-trays-family-catering-los-angeles': '/blog/best-halal-catering-los-angeles-weddings-events',
      'what-to-order-afghan-restaurant-guide-los-angeles': '/blog/complete-guide-to-afghan-food-los-angeles',
      '7-afghan-dishes-to-try': '/blog/complete-guide-to-afghan-food-los-angeles',
      'ultimate-guide-authentic-afghan-street-food-los-angeles': '/blog/complete-guide-to-afghan-food-los-angeles'
    };
    if (blogAliases[postSlug]) {
      return res.redirect(301, blogAliases[postSlug]);
    }

    const snapshot = await db.collection('posts').where('slug', '==', postSlug).limit(1).get();
    
    const templatePath = path.join(__dirname, 'blog-template.html');
    let html = fs.readFileSync(templatePath, 'utf8');

    if (snapshot.empty) {
      html = html.replace(/{{TITLE}}/g, 'Blog Post Not Found | Bigi Awasaana');
      html = html.replace(/{{META_DESC}}/g, "We couldn't find the article you're looking for.");
      html = html.replace(/{{META_ROBOTS}}/g, '<meta name="robots" content="noindex">');
      html = html.replace(/{{OG_IMAGE}}/g, 'https://www.bigiawasaana.com/logo.webp');
      html = html.replace(/{{POST_SLUG}}/g, postSlug);
      html = html.replace(/{{HTML_LANG}}/g, 'en');
      html = html.replace(/{{HTML_DIR}}/g, '');
      html = html.replace(/{{SCHEMA_DATA}}/g, '');
      html = html.replace(/{{META_KEYWORDS}}/g, '');
      html = html.replace(/{{BREADCRUMB_SCHEMA}}/g, '');
      
      const notFoundContent = `
        <section class="blog-article" style="text-align: center; padding-top: clamp(150px, 15vw, 200px); min-height: 60vh;">
          <h1 class="blog-title">404</h1>
          <h2 style="font-family: 'Barlow Condensed'; font-size: 24px; color: var(--white); margin-bottom: 24px;">Post Not Found</h2>
          <p style="color: var(--gray); margin-bottom: 32px;">This post may have been removed or the URL is incorrect.</p>
          <a href="/blog" class="btn-primary">View All Posts</a>
        </section>
      `;
      html = html.replace(/{{POST_CONTENT}}/g, notFoundContent);
      return res.status(404).send(html);
    }

    const postDoc = snapshot.docs[0];
    const post = postDoc.data();

    // Check if redirected (301 Permanent Redirect)
    if (post.status === "redirected" && post.redirectUrl) {
      return res.redirect(301, post.redirectUrl);
    }

    // Check if published
    if (!post.isPublished) {
      html = html.replace(/{{TITLE}}/g, 'Draft | Bigi Awasaana');
      html = html.replace(/{{META_DESC}}/g, "Draft post.");
      html = html.replace(/{{META_ROBOTS}}/g, '<meta name="robots" content="noindex">');
      html = html.replace(/{{OG_IMAGE}}/g, 'https://www.bigiawasaana.com/logo.webp');
      html = html.replace(/{{POST_SLUG}}/g, postSlug);
      html = html.replace(/{{HTML_LANG}}/g, 'en');
      html = html.replace(/{{HTML_DIR}}/g, '');
      html = html.replace(/{{SCHEMA_DATA}}/g, '');
      html = html.replace(/{{META_KEYWORDS}}/g, '');
      html = html.replace(/{{BREADCRUMB_SCHEMA}}/g, '');
      html = html.replace(/{{POST_CONTENT}}/g, '<section class="blog-article"><h2>This post is not published yet.</h2></section>');
      return res.status(404).send(html);
    }

    const isDari = postSlug === 'afghan-food-dari-los-angeles' || post.language === 'fa';
    html = html.replace(/{{HTML_LANG}}/g, isDari ? 'fa' : 'en');
    html = html.replace(/{{HTML_DIR}}/g, isDari ? ' dir="rtl"' : '');

    const rawTitle = (post.title || '').replace(/\s*\|\s*Bigi Awasaana.*$/i, '').trim();
    const title = rawTitle ? `${rawTitle} | Bigi Awasaana` : 'Bigi Awasaana Blog';
    const desc = post.excerpt || `Read ${post.title} on the Bigi Awasaana Blog.`;
    let image = post.coverImage || 'https://www.bigiawasaana.com/logo.webp';
    if (image.startsWith('/')) {
      image = `https://www.bigiawasaana.com${image}`;
    }
    const pubDate = post.publishedAt ? new Date(post.publishedAt.toMillis()).toISOString() : new Date().toISOString();
    const modDate = post.updatedAt ? new Date(post.updatedAt.toMillis()).toISOString() : pubDate;
    const formattedDate = new Date(pubDate).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

    html = html.replace(/{{TITLE}}/g, title);
    html = html.replace(/{{META_DESC}}/g, desc);
    html = html.replace(/{{META_ROBOTS}}/g, '');
    html = html.replace(/{{OG_IMAGE}}/g, image);
    html = html.replace(/{{POST_SLUG}}/g, postSlug);
    
    // Keywords
    if (post.keywords) {
      html = html.replace(/{{META_KEYWORDS}}/g, `<meta name="keywords" content="${post.keywords}">`);
    } else {
      html = html.replace(/{{META_KEYWORDS}}/g, '');
    }

    const schema = {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      "mainEntityOfPage": {
        "@type": "WebPage",
        "@id": `https://www.bigiawasaana.com/blog/${postSlug}`
      },
      "headline": post.title,
      "description": desc,
      "image": image,  
      "author": {
        "@type": "Person",
        "name": "Ahmadullah Hashmatullah",
        "jobTitle": "Founder & Executive Pitmaster",
        "url": "https://www.bigiawasaana.com/author/ahmadullah-hashmatullah",
        "sameAs": [
          "https://www.instagram.com/bigiawasaana",
          "https://www.tiktok.com/@bigiawasaana",
          "https://www.facebook.com/bigiawasaana",
          "https://www.youtube.com/@bigiawasaana"
        ]
      },  
      "publisher": {
        "@type": "Organization",
        "name": "Bigi Awasaana",
        "logo": {
          "@type": "ImageObject",
          "url": "https://www.bigiawasaana.com/logo.webp"
        }
      },
      "datePublished": pubDate,
      "dateModified": modDate
    };
    if (post.keywords) {
      schema.keywords = post.keywords;
    }

    html = html.replace(/{{SCHEMA_DATA}}/g, JSON.stringify(schema, null, 2));

    const breadcrumbSchema = {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      "itemListElement": [
        {
          "@type": "ListItem",
          "position": 1,
          "name": "Home",
          "item": "https://www.bigiawasaana.com/"
        },
        {
          "@type": "ListItem",
          "position": 2,
          "name": "Blog",
          "item": "https://www.bigiawasaana.com/blog"
        },
        {
          "@type": "ListItem",
          "position": 3,
          "name": post.title,
          "item": `https://www.bigiawasaana.com/blog/${postSlug}`
        }
      ]
    };
    html = html.replace(/{{BREADCRUMB_SCHEMA}}/g, JSON.stringify(breadcrumbSchema, null, 2));

    let cleanContent = post.content || '';
    if (post.coverImage) {
      const escapedUrl = post.coverImage.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&');
      // Remove the image if it's wrapped in a <p>
      cleanContent = cleanContent.replace(new RegExp(`<p>\\s*<img[^>]*src=["']${escapedUrl}["'][^>]*>\\s*</p>`, 'gi'), '');
      // Remove just the <img> tag if it wasn't caught above
      cleanContent = cleanContent.replace(new RegExp(`<img[^>]*src=["']${escapedUrl}["'][^>]*>`, 'gi'), '');
    }

    
    // Automated Table of Contents and H2 Anchor Generation
    const tocItems = [];
    let h2Counter = 0;
    cleanContent = cleanContent.replace(/<h2([^>]*)>(.*?)<\/h2>/gi, (match, attrs, text) => {
      h2Counter++;
      const plainText = text.replace(/<[^>]+>/g, '').trim();
      const slug = plainText.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') || ('section-' + h2Counter);
      tocItems.push({ title: plainText, slug });
      if (!attrs.includes('id=')) {
        return '<h2 id="' + slug + '"' + attrs + '>' + text + '</h2>';
      }
      return match;
    });

    let tocHtml = '';
    if (tocItems.length >= 2) {
      tocHtml = `
        <nav class="blog-toc" aria-label="Table of Contents">
          <div class="blog-toc-header">Table of Contents</div>
          <ol class="blog-toc-list">
            ${tocItems.map((item, idx) => `
              <li class="blog-toc-item">
                <a href="#${item.slug}">
                  <span class="blog-toc-num">${idx + 1}.</span>
                  <span>${item.title}</span>
                </a>
              </li>
            `).join('')}
          </ol>
        </nav>
      `;
    }

    const contentHtml = `
      <article class="blog-article">
        <div class="container">
          <header class="blog-header">
            <a href="/blog" class="back-to-blog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg> Back to Blog</a>
            <div class="blog-meta" style="flex-wrap: wrap;">
              <a href="/author/ahmadullah-hashmatullah" style="color: var(--accent); text-decoration: none; font-weight: 700; display: inline-flex; align-items: center; gap: 6px;">
                <span style="color: var(--gray); font-weight: 400;">BY</span> AHMADULLAH HASHMATULLAH
              </a>
              <span style="color: var(--border);">&bull;</span>
              <span class="blog-date">${formattedDate}</span>
              ${modDate && modDate !== pubDate ? `<span style="color: var(--gray-light, #a1a1aa); font-size: 0.95em;">(UPDATED: ${new Date(modDate).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })})</span>` : ''}
              ${post.keywords ? `<span style="color: var(--border);">&bull;</span><span class="blog-category">${post.keywords.split(',')[0].trim()}</span>` : ''}
            </div>
            <h1 class="blog-title">${post.title}</h1>
          </header>
        </div>

        ${post.coverImage ? `
        <div class="blog-hero-image-wrapper">
          <div class="container">
            <img src="${post.coverImage}" alt="${post.title}" class="blog-cover">
          </div>
        </div>
        ` : ''}

        <div class="container">
          <div class="blog-content-wrapper">
            <div class="blog-content">
              ${tocHtml}
              ${cleanContent}
            </div>
            
            
            <!-- E-E-A-T Author Card -->
            <div class="author-bio-card">
              <img src="/logo.webp" alt="Ahmadullah Hashmatullah" class="author-bio-avatar" width="72" height="72">
              <div class="author-bio-meta">
                <div class="author-bio-label">Author &amp; Pitmaster</div>
                <h4 class="author-bio-name"><a href="/author/ahmadullah-hashmatullah">Ahmadullah Hashmatullah</a></h4>
                <p class="author-bio-text">Founder and head pitmaster of Bigi Awasaana, dedicated to authentic Afghan charcoal grilling and 100% hand-slaughtered Zabiha Halal culinary heritage on Victory Blvd in Reseda, Los Angeles.</p>
              </div>
            </div>

            <!-- Catering & Menu CTA Banner -->
            <div class="blog-cta-box" style="margin-top: 48px; background: linear-gradient(135deg, #18181b 0%, #0d0d0f 100%); border: 1px solid var(--border); border-radius: 12px; padding: 32px 24px; text-align: center; position: relative; overflow: hidden;">
              <div style="position: absolute; top: 0; left: 0; width: 100%; height: 3px; background: linear-gradient(90deg, #FF4500, #FF6A00);"></div>
              <div style="font-family: 'Barlow Condensed'; font-size: 13px; font-weight: 700; color: var(--accent); letter-spacing: 2px; text-transform: uppercase; margin-bottom: 8px;">Authentic Afghan Street Food &amp; Charcoal Grill</div>
              <h3 style="font-family: 'Lalezar'; font-size: clamp(26px, 4vw, 36px); color: var(--white); margin: 0 0 12px; line-height: 1.2;">Taste the Fire of Reseda</h3>
              <p style="color: var(--gray-light, #a1a1aa); font-size: 15px; line-height: 1.7; max-width: 620px; margin: 0 auto 24px;">Every skewer is 100% hand-slaughtered Zabiha Halal, marinated in fresh spices, and grilled over red-hot coals. Stop by our trailer on Victory Blvd or build a custom catering package for your event.</p>
              <div style="display: flex; gap: 14px; justify-content: center; flex-wrap: wrap;">
                <a href="/menu" class="btn-primary" style="text-decoration: none; padding: 12px 24px; font-size: 14px; border-radius: 6px; font-weight: 700;">Explore Menu &amp; Order</a>
                <a href="/catering" class="btn-outline" style="text-decoration: none; padding: 12px 24px; font-size: 14px; border-radius: 6px; font-weight: 600;">Build catering package</a>
              </div>
            </div>

            <div class="blog-share" style="margin-top: 40px; padding-top: 24px; border-top: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 16px;">
              <span class="share-text" style="font-family: 'Barlow Condensed'; font-size: 16px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: var(--white);">Share This Guide</span>
              <div class="share-buttons" style="display: flex; gap: 10px; flex-wrap: wrap;">
                <a href="https://twitter.com/intent/tweet?url=https://www.bigiawasaana.com/blog/${postSlug}&text=${encodeURIComponent(post.title)}" target="_blank" rel="noopener" class="share-btn" aria-label="Share on X">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/></svg>
                  <span>Share</span>
                </a>
                <a href="https://www.facebook.com/sharer/sharer.php?u=https://www.bigiawasaana.com/blog/${postSlug}" target="_blank" rel="noopener" class="share-btn" aria-label="Share on Facebook">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M22.675 0h-21.35c-.732 0-1.325.593-1.325 1.325v21.351c0 .731.593 1.324 1.325 1.324h11.495v-9.294h-3.128v-3.622h3.128v-2.671c0-3.1 1.893-4.788 4.659-4.788 1.325 0 2.463.099 2.795.143v3.24l-1.918.001c-1.504 0-1.795.715-1.795 1.763v2.312h3.587l-.467 3.622h-3.12v9.293h6.116c.73 0 1.323-.593 1.323-1.325v-21.35c0-.732-.593-1.325-1.325-1.325z"/></svg>
                  <span>Facebook</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </article>
    `;

    html = html.replace(/{{POST_CONTENT}}/g, contentHtml);

    res.set('Cache-Control', 'public, max-age=60, s-maxage=86400');
    res.status(200).send(html);
  } catch (error) {
    console.error('Error rendering blog page:', error);
    res.status(500).send('Internal Server Error');
  }
});

// ─────────────────────────────────────────────────────────────────
// renderItemPage (SSR for /item/**)
// ─────────────────────────────────────────────────────────────────
exports.renderItemPage = functions.https.onRequest(async (req, res) => {
  try {
    const urlParts = req.path.split('/').filter(Boolean);
    const itemSlug = urlParts[urlParts.length - 1]; 

    if (!itemSlug) {
      return res.status(404).send('Not Found');
    }

    const snapshot = await db.collection('menu').get();
    let selectedItem = null;
    const allItems = [];

    snapshot.forEach(doc => {
      const data = doc.data();
      const name = data.name || '';
      const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      allItems.push({ name, slug, data });
      if (slug === itemSlug) {
        selectedItem = data;
      }
    });

    if (!selectedItem) {
      // 301 Permanent Redirect matching for old SEO links & aliases
      let strippedSlug = itemSlug.replace(/^bigi-s-/, '');
      const oldToNew = {
        'shami-kabob': 'bigi-s-kobideh-kabob-skewer',
        'bigi-s-shami-kabob': 'bigi-s-kobideh-kabob-skewer',
        'qabuli-palou': 'bigi-s-qabuli-palau-lamb-shank',
        'bigi-s-qabuli-palou': 'bigi-s-qabuli-palau-lamb-shank',
        'doogh-yogurt-drink': 'bigi-s-doogh',
        'shawarma': 'bigi-s-chicken-shawarma-wrap',
        'samosa': 'bigi-s-chicken-samosa',
        'smash-burger-with-fries': 'bigi-s-smash-burger',
        'bigi-s-smash-burger-with-fries': 'bigi-s-smash-burger',
        'smash-burger-meal': 'bigi-s-smash-burger',
        'tikka-kabob': 'bigi-s-tikka-kabab-plate',
        'afghan-burger': 'bigi-s-silk-road-wrap-aka-afghan-burger',
        'bigi-s-afghan-burger': 'bigi-s-silk-road-wrap-aka-afghan-burger'
      };
      
      const targetSlug = oldToNew[itemSlug] || oldToNew[strippedSlug];
      if (targetSlug) {
        return res.redirect(301, `/item/${targetSlug}`);
      }

      const match = allItems.find(i => i.slug === strippedSlug) ||
                    allItems.find(i => i.slug.includes(strippedSlug) || strippedSlug.includes(i.slug));
      if (match && match.slug !== itemSlug) {
        return res.redirect(301, `/item/${match.slug}`);
      }
    }

    const templatePath = path.join(__dirname, 'item-template.html');
    let html = fs.readFileSync(templatePath, 'utf8');

    if (!selectedItem) {
      html = html.replace(/{{TITLE}}/g, 'Item Not Found | Bigi Awasaana');
      html = html.replace(/{{META_DESC}}/g, "We couldn't find the menu item you're looking for.");
      html = html.replace(/{{META_ROBOTS}}/g, '<meta name="robots" content="noindex">');
      html = html.replace(/{{OG_IMAGE}}/g, '/assets/logo.webp');
      html = html.replace(/{{ITEM_SLUG}}/g, itemSlug);
      html = html.replace(/{{SCHEMA_DATA}}/g, '');
      html = html.replace(/{{META_KEYWORDS}}/g, '');
      html = html.replace(/{{BREADCRUMB_SCHEMA}}/g, '');

      const notFoundContent = `
        <section class="section" style="padding-top: clamp(120px, 15vw, 160px); background-color: var(--bg); min-height: 60vh; display: flex; align-items: center; justify-content: center; text-align: center;">
          <div class="container" style="max-width: 600px;">
            <h1 class="font-lalezar" style="font-size: clamp(48px, 8vw, 80px); color: var(--accent); margin-bottom: var(--space-s);">404</h1>
            <h2 style="font-family: 'Barlow Condensed'; font-size: 24px; letter-spacing: 2px; text-transform: uppercase; color: var(--white); margin-bottom: var(--space-m);">Item Not Found</h2>
            <p style="color: var(--gray-light); font-size: 1.1rem; line-height: 1.6; margin-bottom: var(--space-l);">
              We couldn't find the menu item you're looking for. It might have been removed or renamed.
            </p>
            <div style="display: flex; gap: 16px; justify-content: center; flex-wrap: wrap;">
              <a href="/menu" class="btn-primary" style="min-width: 160px;">View Menu</a>
            </div>
          </div>
        </section>
      `;
      html = html.replace(/{{ITEM_CONTENT}}/g, notFoundContent);
      return res.status(404).send(html);
    }

    const areasSnapshot = await db.collection('serviceAreas').where('isPublished', '==', true).get();
    const areas = [];
    areasSnapshot.forEach(doc => {
      const data = doc.data();
      if (data.name) areas.push(data.name);
    });

    const priceFormatted = typeof selectedItem.price === 'number' ? selectedItem.price.toFixed(2) : parseFloat(selectedItem.price || 0).toFixed(2);
    const itemName = selectedItem.name;
    const itemDesc = selectedItem.desc || selectedItem.description || `Delicious ${itemName} prepared fresh.`;
    let itemImg = selectedItem.img || selectedItem.image || selectedItem.imageUrl || '/assets/logo.webp';
    if (itemImg.startsWith('/')) {
      itemImg = `https://www.bigiawasaana.com${itemImg}`;
    }
    
    // Create SEO title and desc
    const title = `${itemName} in Reseda | Halal Afghan Menu | Bigi Awasaana`;
    const description = `Order the best ${itemName} near you. ${itemDesc}`;
    const keywords = `best ${itemName} Reseda, ${itemName} near me, Afghan food Reseda, halal food Reseda, halal food truck Los Angeles, Afghan food truck near me, Zabiha Halal, delivery area Reseda, pickup area Reseda`;
    
    html = html.replace(/{{TITLE}}/g, title);
    html = html.replace(/{{META_DESC}}/g, description);

    html = html.replace(/{{META_KEYWORDS}}/g, keywords);
    html = html.replace(/{{META_ROBOTS}}/g, '');
    html = html.replace(/{{OG_IMAGE}}/g, itemImg);
    html = html.replace(/{{ITEM_SLUG}}/g, itemSlug);
    const schemaData = `
    <script type="application/ld+json">
    [{
      "@context": "https://schema.org",
      "@type": "MenuItem",
      "name": "${itemName.replace(/"/g, '\\"')}",
      "description": "${itemDesc.replace(/"/g, '\\"')}",
      "image": "${itemImg}",
      "suitableForDiet": "https://schema.org/HalalDiet",
      "aggregateRating": {
        "@type": "AggregateRating",
        "ratingValue": "4.9",
        "reviewCount": "142",
        "bestRating": "5",
        "worstRating": "1"
      },
      "offers": {
        "@type": "Offer",
        "price": "${priceFormatted}",
        "priceCurrency": "USD",
        "availability": "https://schema.org/InStock",
        "hasMerchantReturnPolicy": {
          "@type": "MerchantReturnPolicy",
          "applicableCountry": "US",
          "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
          "merchantReturnDays": 14,
          "returnMethod": "https://schema.org/ReturnByMail",
          "returnFees": "https://schema.org/FreeReturn"
        }
      }
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      "mainEntity": [{
        "@type": "Question",
        "name": "Is the ${itemName} halal?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Yes, our ${itemName} is 100% Zabiha Halal, cooked to perfection at Bigi Awasaana."
        }
      }, {
        "@type": "Question",
        "name": "Do you deliver ${itemName} in Los Angeles?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Yes, we deliver ${itemName} across Los Angeles via Uber Eats and DoorDash, and offer pickup in Reseda."
        }
      }]
    }]
    </script>
    `;
    html = html.replace(/{{SCHEMA_DATA}}/g, schemaData);

    const areasText = areas.length > 0 
      ? `We proudly serve our famous ${itemName} to customers in Reseda and surrounding areas including ${areas.slice(0, -1).join(', ')}${areas.length > 1 ? ' and ' : ''}${areas[areas.length - 1]}. Stop by for pickup or order delivery today!` 
      : `Stop by for pickup or order delivery today in Reseda, CA!`;

    const itemContent = `
      <section class="section" style="padding-top: clamp(120px, 15vw, 160px); background-color: var(--bg); min-height: 80vh;">
        <div class="container" style="max-width: 1000px; margin: 0 auto;">
          
          <!-- Back button -->
          <a href="/menu" style="display: inline-flex; align-items: center; gap: 8px; color: var(--gray); text-decoration: none; font-family: 'Barlow Condensed'; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 32px; font-weight: 600;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
            Back to Menu
          </a>

          <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 48px; align-items: start;">
            <!-- Image -->
            <div style="width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden; background: var(--surface); border: 1px solid var(--border);">
              <img src="${itemImg}" alt="${itemName.replace(/"/g, '&quot;')}" style="width: 100%; height: 100%; object-fit: cover;">
            </div>

            <!-- Content -->
            <div>
              <h1 class="font-lalezar" style="font-size: clamp(36px, 6vw, 56px); color: var(--accent); margin-bottom: 8px; line-height: 1.1;">Halal ${itemName} in Los Angeles</h1>
              <div style="font-size: 28px; color: var(--white); font-family: 'Barlow Condensed'; font-weight: 600; margin-bottom: 24px;">$${priceFormatted}</div>
              
              <div style="font-size: 1.1rem; line-height: 1.8; color: var(--gray-light); margin-bottom: 32px;">
                <p>${itemDesc}</p>
              </div>

              <!-- SEO Local Text -->
              <div style="background: rgba(255, 69, 0, 0.05); border: 1px solid rgba(255, 69, 0, 0.2); border-radius: 8px; padding: 20px; margin-bottom: 32px;">
                <h3 style="color: var(--white); font-family: 'Barlow Condensed'; font-size: 16px; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 8px;">Order ${itemName} Near Me</h3>
                <p style="color: var(--gray); font-size: 14px; line-height: 1.6;">${areasText}</p>
              </div>

              <!-- CTA Buttons -->
              <div style="display: flex; flex-direction: column; gap: 16px;">
                <a href="/menu" class="btn-primary" style="text-align: center; width: 100%;">Order for Pickup</a>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                  <a href="https://www.ubereats.com/store/bigi-awasaana-%E2%80%93-halal-burgers-%26-kabobs/F2Nn6alaR6eTb6AAwVxq4g?diningMode=DELIVERY&sc=SEARCH_SUGGESTION" target="_blank" rel="noopener" class="btn-outline" style="text-align: center; padding: 12px; border-color: rgba(6, 193, 103, 0.5); background: rgba(6, 193, 103, 0.1);">Uber Eats</a>
                  <a href="https://www.doordash.com/store/bigi-awasaana-(afghan-halal-cuisine)-reseda-45987589/111478560/?event_type=autocomplete&pickup=false" target="_blank" rel="noopener" class="btn-outline" style="text-align: center; padding: 12px; border-color: rgba(255, 48, 8, 0.5); background: rgba(255, 48, 8, 0.1);">DoorDash</a>
                </div>
              </div>
            </div>
            </div>
          </div>
          
          <div style="margin-top: 60px; padding-top: 40px; border-top: 1px solid var(--border);">
            <h3 style="font-family: 'Barlow Condensed'; font-size: 20px; color: var(--accent); margin-bottom: 16px;">Explore More Halal Afghan Food</h3>
            <div style="display: flex; flex-wrap: wrap; gap: 10px;">
              ${allItems.filter(i => i.slug !== itemSlug && !i.hidden).map(i => `<a href="/item/${i.slug}" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">${i.name}</a>`).join('')}
            </div>
            <h3 style="font-family: 'Barlow Condensed'; font-size: 20px; color: var(--accent); margin-top: 32px; margin-bottom: 16px;">Delivery Service Areas</h3>
            <div style="display: flex; flex-wrap: wrap; gap: 10px;">
              ${areas.map(a => { const s = a.toLowerCase().replace(/\s+/g, '-'); return `<a href="/areas/${s}" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Delivery to ${a}</a>`; }).join('')}
            </div>
          </div>

        </div>
      </section>
    `;

    html = html.replace(/{{ITEM_CONTENT}}/g, itemContent);

    res.set('Cache-Control', 'public, max-age=60, s-maxage=3600');
    res.status(200).send(html);

  } catch (error) {
    console.error('Error rendering item page:', error);
    res.status(500).send('Internal Server Error');
  }
});

// ─────────────────────────────────────────────────────────────────
// renderAreaPage (SSR for /areas/**)
// ─────────────────────────────────────────────────────────────────
exports.renderAreaPage = functions.https.onRequest(async (req, res) => {
  try {
    const urlParts = req.path.split('/').filter(Boolean);
    const areaId = urlParts[urlParts.length - 1]; // e.g. "tarzana"

    if (!areaId) {
      return res.status(404).send('Not Found');
    }

    const areaDoc = await db.collection('serviceAreas').doc(areaId).get();
    
    if (!areaDoc.exists) {
      const templatePath = path.join(__dirname, 'area-template.html');
      let html = fs.readFileSync(templatePath, 'utf8');

      html = html.replace(/{{TITLE}}/g, 'Area Not Found | Bigi Awasaana');
      html = html.replace(/{{META_DESC}}/g, "We couldn't find the neighborhood page you're looking for.");
      html = html.replace(/{{META_ROBOTS}}/g, '<meta name="robots" content="noindex">');

      const notFoundContent = `
        <section class="section" style="padding-top: clamp(120px, 15vw, 160px); background-color: var(--bg); min-height: 60vh; display: flex; align-items: center; justify-content: center; text-align: center;">
          <div class="container" style="max-width: 600px;">
            <h1 class="font-lalezar" style="font-size: clamp(48px, 8vw, 80px); color: var(--accent); margin-bottom: var(--space-s);">404</h1>
            <h2 style="font-family: 'Barlow Condensed'; font-size: 24px; letter-spacing: 2px; text-transform: uppercase; color: var(--white); margin-bottom: var(--space-m);">Area Not Found</h2>
            <p style="color: var(--gray-light); font-size: 1.1rem; line-height: 1.6; margin-bottom: var(--space-l);">
              We couldn't find the neighborhood page you're looking for. It might have been moved or doesn't exist yet.
            </p>
            <div style="display: flex; gap: 16px; justify-content: center; flex-wrap: wrap;">
              <a href="/menu" class="btn-primary" style="min-width: 160px;">View Menu</a>
              <a href="/" class="btn-outline" style="min-width: 160px;">Go Home</a>
            </div>
          </div>
        </section>
      `;

      html = html.replace(/{{AREA_CONTENT}}/g, notFoundContent);
      return res.status(404).send(html);
    }

    const areaData = areaDoc.data();
    
    // Read the bundled template
    const templatePath = path.join(__dirname, 'area-template.html');
    let html = fs.readFileSync(templatePath, 'utf8');

    // Replace SEO placeholders
    const title = areaData.title || `Halal Afghan Food Delivery in ${areaData.name || areaId} | Bigi Awasaana`;
    const description = areaData.metaDescription || `Order the best Halal Afghan street food, kabobs, and bolani in ${areaData.name || areaId}.`;
    
    html = html.replace(/{{TITLE}}/g, title);
    html = html.replace(/{{META_DESC}}/g, description);

    // Generate area schema and inject
    const areaSchemaData = `
    <script type="application/ld+json">
    {
      "@context": "https://schema.org",
      "@type": "FoodEstablishment",
      "name": "Bigi Awasaana",
      "image": "https://www.bigiawasaana.com/logo.webp",
      "url": "https://www.bigiawasaana.com/areas/${areaId}",
      "telephone": "+13239211646",
      "servesCuisine": ["Afghan", "Middle Eastern", "Halal"],
      "areaServed": {
        "@type": "City",
        "name": "${areaData.name || areaId}"
      }
    }
    </script>
    `;
    html = html.replace(/{{SCHEMA_DATA}}/g, areaSchemaData);


    // Thin content safeguard
    if (areaData.isPublished === false) {
      html = html.replace(/{{META_ROBOTS}}/g, '<meta name="robots" content="noindex">');
    } else {
      html = html.replace(/{{META_ROBOTS}}/g, ''); // leave blank
    }
    html = html.replace(/{{AREA_ID}}/g, areaId);

    const areaContent = `
      <section class="section" style="margin-top: 100px; padding-top: 60px; background-color: var(--bg); min-height: 60vh; position: relative;">
        <div class="hero-watermark" style="position: absolute; top: -20px; left: 0; width: 100%; text-align: center; font-family: 'Lalezar', cursive; font-size: clamp(60px, 12vw, 150px); color: rgba(255,255,255,0.03); z-index: 0; pointer-events: none; white-space: nowrap; overflow: hidden;">Premium Halal Afghan</div>
        <div class="container text-center-mobile" style="max-width: 800px; margin: 0 auto; position: relative; z-index: 1;">
          <h1 class="font-lalezar" style="font-size: clamp(36px, 6vw, 64px); color: var(--accent); margin-bottom: var(--space-xs);">${areaData.headline || 'Takeout Near ' + (areaData.name || areaId)}</h1>
          ${areaData.driveTime ? `<p style="color: var(--gray); font-family: 'Barlow Condensed'; font-size: 1.2rem; letter-spacing: 1px; text-transform: uppercase; margin-bottom: var(--space-m);">Just a ${areaData.driveTime} drive to Reseda</p>` : ''}
          <div style="font-size: 1.1rem; line-height: 1.8; color: var(--gray-light); margin-bottom: var(--space-l);">
            ${areaData.introText ? `<p>${areaData.introText}</p>` : '<p>Experience the authentic taste of the Silk Road right here in the San Fernando Valley.</p>'}
          </div>
          <div style="display: flex; gap: 16px; justify-content: center; flex-wrap: wrap; margin-bottom: 40px;">
            <a href="/menu" class="btn-primary">Order for Pickup</a>
            <a href="/#delivery" class="btn-outline">Order Delivery</a>
          </div>
          
          <!-- Location and Contact -->
          <div style="background: var(--surface); padding: 24px; border-radius: 12px; border: 1px solid var(--border); margin-bottom: 40px;">
            <h3 style="font-family: 'Barlow Condensed'; font-size: 24px; color: var(--accent); margin-bottom: 12px; text-transform: uppercase; letter-spacing: 1px;">Visit Us</h3>
            <p style="color: var(--gray-light); font-size: 1.1rem; margin-bottom: 8px;">18411 Victory Blvd, Reseda, CA 91335</p>
            <p style="margin-bottom: 24px;">
              <a href="tel:+13239211646" style="color: var(--white); font-weight: bold; font-size: 1.2rem; text-decoration: none;">📞 (323) 921-1646</a>
            </p>
            <div style="display: flex; gap: 16px; justify-content: center; flex-wrap: wrap;">
              <a href="https://maps.app.goo.gl/HRWCNVDR8fsv5jzv8" target="_blank" rel="noopener" class="btn-outline" style="display: flex; align-items: center; gap: 8px;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
                Get Directions
              </a>
            </div>
          </div>

          <div class="map-container" style="border-radius: 12px; overflow: hidden; border: 1px solid var(--border);">
            <iframe width="100%" height="350" style="border:0;" loading="lazy" allowfullscreen src="https://maps.google.com/maps?q=18411+Victory+Blvd,+Reseda,+CA&t=&z=14&ie=UTF8&iwloc=&output=embed"></iframe>
          </div>

          <!-- Internal Menu Links for Area Pages -->
          <div style="margin-top: 60px; padding-top: 40px; border-top: 1px solid var(--border); text-align: left;">
            <h3 style="font-family: 'Barlow Condensed'; font-size: 20px; color: var(--accent); margin-bottom: 16px;">Popular Delivery Items in ${areaData.name || areaId}</h3>
            <div style="display: flex; flex-wrap: wrap; gap: 10px;">
              <a href="/item/bigi-s-tikka-kabob" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Chicken Tikka Kabob</a>
              <a href="/item/bigi-s-shami-kabob" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Shami Kabob</a>
              <a href="/item/bigi-s-qabuli-palou" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Qabuli Palou</a>
              <a href="/item/bigi-s-samosa" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Samosa</a>
              <a href="/item/bigi-s-bolani" style="padding: 8px 14px; background: rgba(255,255,255,0.02); border: 1px solid var(--border); border-radius: 6px; color: var(--gray); text-decoration: none; font-size: 13px; transition: all 0.2s;" onmouseover="this.style.borderColor='var(--accent)'; this.style.color='var(--white)'; this.style.background='rgba(255,69,0,0.05)'" onmouseout="this.style.borderColor='var(--border)'; this.style.color='var(--gray)'; this.style.background='rgba(255,255,255,0.02)'">Bolani</a>
            </div>
          </div>

        </div>
      </section>
    `;

    html = html.replace(/{{AREA_CONTENT}}/g, areaContent);

    // Cache headers: 1 hour CDN cache
    res.set('Cache-Control', 'public, max-age=60, s-maxage=3600');
    res.status(200).send(html);

  } catch (error) {
    console.error('Error rendering area page:', error);
    res.status(500).send('Internal Server Error');
  }
});

// ─────────────────────────────────────────────────────────────────
// renderSitemap (SSR for /sitemap.xml)
// ─────────────────────────────────────────────────────────────────
exports.renderSitemap = functions.https.onRequest(async (req, res) => {
  try {
    const baseUrl = 'https://www.bigiawasaana.com';
    const now = new Date().toISOString().split('T')[0];
    
    // Core static URLs
    let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>${baseUrl}/menu</loc>
    <lastmod>${now}</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
  </url>
  <url>
    <loc>${baseUrl}/specials</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${baseUrl}/locations</loc>
    <lastmod>${now}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${baseUrl}/catering</loc>
    <lastmod>${now}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${baseUrl}/faq</loc>
    <lastmod>${now}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>
  <url>
    <loc>${baseUrl}/shop</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>${baseUrl}/careers</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>
  <url>
    <loc>${baseUrl}/blog</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`;

    // Static area pages (always present as generated HTML files)
    const staticAreaSlugs = [
      'reseda', 'tarzana', 'winnetka', 'lake-balboa', 'northridge',
      'canoga-park', 'west-hills', 'van-nuys', 'encino', 'woodland-hills'
    ];

    // Merge with any Firestore-published areas (deduplication)
    const allAreaSlugs = new Set(staticAreaSlugs);
    try {
      const areasSnapshot = await db.collection('serviceAreas')
        .where('isPublished', '==', true)
        .get();
      areasSnapshot.forEach(doc => allAreaSlugs.add(doc.id));
    } catch (e) {
      // Firestore may be empty — that's fine, we have the static list
    }

    allAreaSlugs.forEach(slug => {
      xml += `
  <url>
    <loc>${baseUrl}/areas/${slug}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.6</priority>
  </url>`;
    });

    // Fetch menu items for individual item pages
    const menuSnapshot = await db.collection('menu').get();
    menuSnapshot.forEach(doc => {
      const data = doc.data();
      if (data.name) {
        const itemSlug = data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
        xml += `
  <url>
    <loc>${baseUrl}/item/${itemSlug}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.7</priority>
  </url>`;
      }
    });

    // Fetch published blog posts (excluding redirects and deduplicating)
    const postsSnapshot = await db.collection('posts')
      .where('isPublished', '==', true)
      .get();
    const seenBlogSlugs = new Set();
    postsSnapshot.forEach(doc => {
      const data = doc.data();
      const slug = (data.slug || '').trim();
      if (slug && data.status !== 'redirected' && !seenBlogSlugs.has(slug)) {
        seenBlogSlugs.add(slug);
        xml += `
  <url>
    <loc>${baseUrl}/blog/${slug}</loc>
    <lastmod>${now}</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.6</priority>
  </url>`;
      }
    });

    xml += `\n</urlset>`;

    res.set('Content-Type', 'application/xml');
    res.set('Cache-Control', 'public, max-age=60, s-maxage=3600');
    res.status(200).send(xml);

  } catch (error) {
    console.error('Error generating sitemap:', error);
    res.status(500).send('Internal Server Error');
  }
});


// ============================================================================
// renderBlogIndex (SSR for /blog)
// ============================================================================
exports.renderBlogIndex = functions.https.onRequest(async (req, res) => {
  try {
    const templatePath = path.join(__dirname, 'blog.html');
    if (!fs.existsSync(templatePath)) {
      // Fallback if running locally or not deployed properly
      return res.status(404).send('blog.html template not found');
    }
    let html = fs.readFileSync(templatePath, 'utf8');

    // Fetch published posts
    const snapshot = await db.collection('posts')
      .where('isPublished', '==', true)
      .orderBy('updatedAt', 'desc')
      .limit(20)
      .get();

    let postsHtml = '';

    if (snapshot.empty) {
      postsHtml = '<div style="grid-column: 1 / -1; text-align: center; color: var(--gray); padding: 40px 0;">No posts available yet. Check back soon!</div>';
    } else {
      snapshot.forEach(doc => {
        const post = doc.data();
        const dateStr = post.updatedAt ? new Date(post.updatedAt.toMillis()).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) : '';
        const imgHtml = post.coverImage ? `<img src="${post.coverImage}" alt="${post.title}" loading="lazy">` : '';
        const excerpt = post.excerpt || '';
        
        postsHtml += `
          <a href="/blog/${post.slug}" class="blog-card" style="text-decoration: none; color: inherit; display: block; border-radius: 8px; overflow: hidden; background: var(--surface); border: 1px solid var(--border); transition: transform 0.2s;">
            ${imgHtml}
            <div style="padding: 24px;">
              ${dateStr ? `<span style="color: var(--accent); font-size: 14px; font-weight: 600; text-transform: uppercase;">${dateStr}</span>` : ''}
              <h2 style="margin: 8px 0; font-size: 24px;">${post.title}</h2>
              <p style="color: var(--gray); line-height: 1.5;">${excerpt}</p>
            </div>
          </a>
        `;
      });
    }

    // Replace the loader with actual posts
    html = html.replace(/<div id="blog-feed-container" class="blog-feed">([\s\S]*?)<\/div>\s*<\/div>\s*<\/section>/, `<div id="blog-feed-container" class="blog-feed">${postsHtml}</div></div></section>`);

    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.status(200).send(html);
  } catch (error) {
    console.error('Error in renderBlogIndex:', error);
    res.status(500).send('Internal Server Error');
  }
});

// ============================================================================
// renderShopCatalog (SSR for /shop)
// ============================================================================
exports.renderShopCatalog = functions.https.onRequest(async (req, res) => {
  try {
    const templatePath = path.join(__dirname, 'shop-template.html');
    if (!fs.existsSync(templatePath)) {
      return res.status(404).send('Shop template not found');
    }
    const html = fs.readFileSync(templatePath, 'utf8');
    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.status(200).send(html);
  } catch (error) {
    console.error('Error in renderShopCatalog:', error);
    res.status(500).send('Internal Server Error');
  }
});

// ============================================================================
// renderRetailItemPage (SSR for /shop/item/**)
// ============================================================================
exports.renderRetailItemPage = functions.https.onRequest(async (req, res) => {
  try {
    const urlParts = req.path.split('/').filter(Boolean);
    const itemSlug = urlParts[urlParts.length - 1];

    const templatePath = path.join(__dirname, 'shop-template.html');
    if (!fs.existsSync(templatePath)) {
      return res.status(404).send('Shop template not found');
    }
    let html = fs.readFileSync(templatePath, 'utf8');

    if (itemSlug && itemSlug !== 'shop' && itemSlug !== 'item') {
      try {
        let item = null;
        let itemId = itemSlug;

        // 1. Try by slug
        const slugSnap = await db.collection('retail_items').where('slug', '==', itemSlug).limit(1).get();
        if (!slugSnap.empty) {
          item = slugSnap.docs[0].data();
          itemId = slugSnap.docs[0].id;
        } else {
          // 2. Try by direct document ID
          const docSnap = await db.collection('retail_items').doc(itemSlug).get();
          if (docSnap.exists) {
            item = docSnap.data();
            itemId = docSnap.id;
          } else {
            // 3. Fallback scan across all docs (case-insensitive id or name)
            const allSnap = await db.collection('retail_items').get();
            allSnap.forEach(d => {
              const data = d.data();
              const slugified = (data.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
              const cleanDId = d.id.toLowerCase().replace(/j/g, 'l');
              const cleanTarget = itemSlug.toLowerCase().replace(/j/g, 'l');
              if (d.id.toLowerCase() === itemSlug.toLowerCase() || cleanDId === cleanTarget || slugified === itemSlug.toLowerCase() || (data.slug && data.slug.toLowerCase() === itemSlug.toLowerCase())) {
                item = data;
                itemId = d.id;
              }
            });
          }
        }

        if (item) {
          const itemName = item.name || 'Afghan Specialty Product';
          const itemPrice = typeof item.price === 'number' ? item.price : parseFloat(item.price || 0);
          const itemWeight = item.weight || 4;
          const itemImage = item.image || 'https://www.bigiawasaana.com/hero-food-spread.jpg';
          const canonicalUrl = 'https://www.bigiawasaana.com/shop/item/' + itemSlug;

          // Clean description excerpt
          let cleanDesc = (item.description || 'Authentic Afghan specialty product from Bigi Awasaana. Shipped nationwide.')
            .replace(/###\s*Product Description/gi, '')
            .replace(/###\s*[^\n]+/g, '')
            .replace(/\*\*([^\*]+)\*\*/g, '$1')
            .replace(/\*([^\*]+)\*/g, '$1')
            .replace(/\n+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
          if (cleanDesc.length > 160) cleanDesc = cleanDesc.substring(0, 157) + '...';

          html = html.replace(/<title>[\s\S]*?<\/title>/, '<title>' + itemName + ' | Nationwide Shipping | Bigi Awasaana</title>');
          html = html.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + cleanDesc.replace(/"/g, '&quot;') + '">');
          html = html.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + canonicalUrl + '">');
          html = html.replace(/<meta property="og:title" content="[^"]*">/, '<meta property="og:title" content="' + itemName + ' | Bigi Awasaana">');
          html = html.replace(/<meta property="og:description" content="[^"]*">/, '<meta property="og:description" content="' + cleanDesc.replace(/"/g, '&quot;') + '">');
          html = html.replace(/<meta property="og:image" content="[^"]*">/, '<meta property="og:image" content="' + itemImage + '">');
          html = html.replace(/<meta property="og:url" content="[^"]*">/, '<meta property="og:url" content="' + canonicalUrl + '">');

          // Product Schema
          const productSchema = `
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "Product",
    "name": "${itemName.replace(/"/g, '\\"')}",
    "image": "${itemImage}",
    "description": "${cleanDesc.replace(/"/g, '\\"')}",
    "brand": {
      "@type": "Brand",
      "name": "Bigi Awasaana"
    },
    "offers": {
      "@type": "Offer",
      "url": "${canonicalUrl}",
      "priceCurrency": "USD",
      "price": "${itemPrice.toFixed(2)}",
      "availability": "https://schema.org/InStock",
      "itemCondition": "https://schema.org/NewCondition",
      "hasMerchantReturnPolicy": {
        "@type": "MerchantReturnPolicy",
        "applicableCountry": "US",
        "returnPolicyCategory": "https://schema.org/MerchantReturnFiniteReturnWindow",
        "merchantReturnDays": 14,
        "returnMethod": "https://schema.org/ReturnByMail",
        "returnFees": "https://schema.org/FreeReturn"
      },
      "shippingDetails": {
        "@type": "OfferShippingDetails",
        "shippingRate": {
          "@type": "MonetaryAmount",
          "value": "5.00",
          "currency": "USD"
        },
        "shippingDestination": {
          "@type": "DefinedRegion",
          "addressCountry": "US"
        },
        "deliveryTime": {
          "@type": "ShippingDeliveryTime",
          "handlingTime": { "@type": "QuantitativeValue", "minValue": 1, "maxValue": 2, "unitCode": "DAY" },
          "transitTime": { "@type": "QuantitativeValue", "minValue": 2, "maxValue": 5, "unitCode": "DAY" }
        }
      }
    }
  }
  </script>
`;
          html = html.replace('</head>', productSchema + '\n</head>');

          // Render formatted markdown description
          const blocks = (item.description || '').split(/\n\s*\n/);
          const formattedHtmlDesc = blocks.map(b => {
            let t = b.trim();
            if (!t) return '';
            if (/^###\s*/.test(t)) {
              const h = t.replace(/^###\s*/, '').replace(/\*\*/g, '').trim();
              if (h.toLowerCase() === 'product description') return '';
              return '<h3 style="font-family: \'Barlow Condensed\'; font-size: 22px; font-weight: 700; color: var(--accent); text-transform: uppercase; letter-spacing: 1px; margin: 24px 0 10px;">' + h + '</h3>';
            }
            if (/^\*\*([^\*]+)\*\*\.?$/.test(t)) {
              return '<p style="font-family: \'Barlow Condensed\'; font-size: 20px; font-weight: 700; color: var(--white); text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 12px;">' + t.replace(/\*\*/g, '').trim() + '</p>';
            }
            return '<p style="color: var(--gray-light, #d1d1d1); font-size: 15px; line-height: 1.7; margin: 0 0 16px;">' + t.replace(/\*\*([^\*]+)\*\*/g, '<strong style="color: var(--white); font-weight: 600;">$1</strong>').replace(/\*([^\*]+)\*/g, '<em>$1</em>') + '</p>';
          }).filter(Boolean).join('');

          // Injected PDP HTML
          const pdpHtml = `
  <main id="main-content">
    <section class="retail-pdp-section" style="padding-top: clamp(120px, 15vw, 160px); padding-bottom: 80px; background: var(--bg); min-height: 85vh;">
      <div class="container" style="max-width: 1100px; margin: 0 auto; padding: 0 20px;">
        
        <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 32px; flex-wrap: wrap; gap: 16px;">
          <a href="/shop" style="display: inline-flex; align-items: center; gap: 8px; color: var(--gray); text-decoration: none; font-family: 'Barlow Condensed'; font-size: 14px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px;">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
            Back to All Spices
          </a>
          <nav aria-label="Breadcrumb" style="font-size: 13px; color: var(--gray);">
            <a href="/" style="color: var(--gray); text-decoration: none;">Home</a> / 
            <a href="/shop" style="color: var(--gray); text-decoration: none;">Shop</a> / 
            <span style="color: var(--accent);">${itemName}</span>
          </nav>
        </div>

        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: clamp(32px, 5vw, 64px); align-items: start;">
          <div style="background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; padding: 32px; text-align: center;">
            <img src="${itemImage}" alt="${itemName}" style="max-width: 100%; height: auto; max-height: 440px; object-fit: contain; margin: 0 auto; display: block;" width="400" height="400">
            <div style="margin-top: 24px; padding-top: 16px; border-top: 1px solid var(--border); display: flex; justify-content: space-around; font-family: 'Barlow Condensed'; font-size: 13px; color: var(--gray); text-transform: uppercase; letter-spacing: 1px;">
              <span>Net Wt: <strong style="color: var(--white);">${itemWeight} oz (113g)</strong></span>
              <span>&bull;</span>
              <span>Packaging: <strong style="color: var(--white);">Sealed Shaker Bottle</strong></span>
            </div>
          </div>

          <div>
            <div style="font-family: 'Barlow Condensed'; font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; color: var(--accent); margin-bottom: 8px;">
              100% Zabiha Halal &bull; Silk Road Specialty Blend
            </div>
            
            <h1 class="font-lalezar" style="font-size: clamp(32px, 5vw, 44px); color: var(--white); margin: 0 0 12px; line-height: 1.15;">
              ${itemName}
            </h1>

            <div style="display: flex; align-items: baseline; gap: 16px; margin-bottom: 24px; flex-wrap: wrap;">
              <span style="font-family: 'Barlow Condensed'; font-size: 36px; font-weight: 700; color: var(--accent); line-height: 1;">
                ${itemPrice.toFixed(2)}
              </span>
              <span style="display: inline-flex; align-items: center; gap: 6px; background: rgba(74, 222, 128, 0.1); border: 1px solid rgba(74, 222, 128, 0.3); border-radius: 4px; padding: 4px 10px; font-size: 12px; font-weight: 600; color: #4ade80; text-transform: uppercase; letter-spacing: 0.5px;">
                In Stock &bull; Ships Nationwide
              </span>
            </div>

            <div style="display: flex; gap: 16px; align-items: center; margin-bottom: 32px; flex-wrap: wrap;">
              <div style="display: flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; background: var(--surface); height: 50px;">
                <button type="button" onclick="window.changeDetailQty(-1)" style="background: none; border: none; color: var(--white); width: 44px; height: 100%; font-size: 18px; font-weight: bold; cursor: pointer;">-</button>
                <span id="detail-qty" style="width: 44px; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: 700; color: var(--white);">1</span>
                <button type="button" onclick="window.changeDetailQty(1)" style="background: none; border: none; color: var(--white); width: 44px; height: 100%; font-size: 18px; font-weight: bold; cursor: pointer;">+</button>
              </div>
              
              <button type="button" onclick="window.addShopItemToCart('${itemId}')" class="btn-primary" style="flex: 1; min-width: 200px; height: 50px; font-family: 'Barlow Condensed'; font-size: 18px; font-weight: 700; letter-spacing: 1.5px; text-transform: uppercase; display: inline-flex; align-items: center; justify-content: center; gap: 10px; cursor: pointer; border: none; border-radius: 6px;">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
                Add to Bag &bull; ${itemPrice.toFixed(2)}
              </button>
            </div>

            <div class="product-description-content" style="border-top: 1px solid var(--border); padding-top: 24px; margin-bottom: 32px;">
              ${formattedHtmlDesc}
            </div>

            <div style="background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 20px; display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px;">
              <div style="display: flex; gap: 12px; align-items: center;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>
                <div>
                  <div style="font-family: 'Barlow Condensed'; font-size: 13px; font-weight: 700; text-transform: uppercase; color: var(--white);">100% Pure Spices</div>
                  <div style="font-size: 12px; color: var(--gray);">Zero fillers, preservatives or artificial MSG</div>
                </div>
              </div>
              <div style="display: flex; gap: 12px; align-items: center;">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>
                <div>
                  <div style="font-family: 'Barlow Condensed'; font-size: 13px; font-weight: 700; text-transform: uppercase; color: var(--white);">Fast Nationwide Dispatch</div>
                  <div style="font-size: 12px; color: var(--gray);">Orders ship within 48 hours across the US</div>
                </div>
              </div>
            </div>

          </div>
        </div>

      </div>
    </section>
  </main>
`;

          html = html.replace(/<main id="main-content">[\s\S]*?<\/main>/, pdpHtml);
        }
      } catch (err) {
        console.warn('Could not fetch retail item for SSR:', err);
      }
    }

    res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    res.status(200).send(html);
  } catch (error) {
    console.error('Error in renderRetailItemPage:', error);
    res.status(500).send('Internal Server Error');
  }
});
