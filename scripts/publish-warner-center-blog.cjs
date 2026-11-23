const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const admin = require('firebase-admin');
const { getApps, initializeApp, applicationDefault } = admin;
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const sharp = require('sharp');

const credPath = 'C:\\Users\\User\\AppData\\Roaming\\firebase\\bigiawasaana_gmail_com_application_default_credentials.json';
if (fs.existsSync(credPath)) {
  process.env.GOOGLE_APPLICATION_CREDENTIALS = credPath;
}

if (!getApps().length) {
  initializeApp({
    credential: applicationDefault(),
    projectId: 'bigi-awasaana-7b3ce',
    storageBucket: 'bigi-awasaana-7b3ce.firebasestorage.app'
  });
}

const db = getFirestore();
const bucket = getStorage().bucket();

const SLUG = 'halal-food-near-warner-center-woodland-hills';
const TITLE = 'Best Halal Food Near Warner Center & Woodland Hills | Bigi Awasaana';
const EXCERPT = 'Looking for the best halal food near Warner Center and Woodland Hills? Bigi Awasaana serves 100% hand-slaughtered Zabiha Halal charcoal kabobs, gyro rice bowls, and catering just 8 minutes east on Victory Blvd.';
const KEYWORDS = 'halal food near warner center, halal food woodland hills, westfield topanga halal food, halal lunch warner center, corporate halal catering woodland hills, zabiha halal reseda, best halal food warner center';

const blogContent = `<style>
  .blog-post-styled {
    font-family: 'Outfit', sans-serif;
    color: var(--gray, #A0A0A0);
    line-height: 1.8;
    font-size: 1.1rem;
  }
  .blog-post-styled h2 {
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 2.2rem;
    color: var(--white, #FFFFFF);
    text-transform: uppercase;
    letter-spacing: 1px;
    margin-top: 48px;
    margin-bottom: 20px;
    border-bottom: 2px solid rgba(255, 106, 0, 0.25);
    padding-bottom: 8px;
    line-height: 1.2;
  }
  .blog-post-styled h3 {
    font-size: 1.4rem;
    color: var(--white, #FFFFFF);
    margin-top: 28px;
    margin-bottom: 12px;
  }
  .blog-post-styled p {
    margin-bottom: 20px;
  }
  .blog-post-styled ul, .blog-post-styled ol {
    margin-bottom: 24px;
    padding-left: 20px;
  }
  .blog-post-styled li {
    margin-bottom: 8px;
  }
  .blog-post-styled strong {
    color: var(--white, #FFFFFF);
  }
  .blog-post-styled a {
    color: #ff6a00;
    text-decoration: underline;
    font-weight: 600;
  }
  .blog-post-styled .info-card {
    background: #111111;
    border: 1px solid #27272a;
    border-radius: 4px;
    padding: 24px;
    margin: 32px 0;
  }
  .blog-post-styled .comparison-table-wrapper {
    overflow-x: auto;
    margin: 32px 0;
    border: 1px solid #27272a;
    border-radius: 4px;
    background: #111111;
  }
  .blog-post-styled table {
    width: 100%;
    border-collapse: collapse;
    text-align: left;
    font-size: 1rem;
  }
  .blog-post-styled th {
    background: #18181b;
    color: #ffffff;
    font-weight: 700;
    padding: 14px 18px;
    border-bottom: 2px solid #ff6a00;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 1.2rem;
    letter-spacing: 0.5px;
    text-transform: uppercase;
  }
  .blog-post-styled td {
    padding: 14px 18px;
    border-bottom: 1px solid #27272a;
    color: #a0a0a0;
  }
  .blog-post-styled tr:last-child td {
    border-bottom: none;
  }
  .blog-post-styled td strong {
    color: #ffffff;
  }
  .blog-post-styled .faq-box {
    background: #111111;
    border: 1px solid #27272a;
    border-radius: 4px;
    padding: 20px;
    margin-bottom: 16px;
  }
  .blog-post-styled .faq-q {
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 1.3rem;
    font-weight: 700;
    color: #ffffff;
    letter-spacing: 0.5px;
    margin-bottom: 8px;
    text-transform: uppercase;
  }
  .blog-post-styled .faq-a {
    margin-bottom: 0;
  }
  .blog-post-styled .cta-box {
    background: #141416;
    border: 1px solid #ff6a00;
    border-radius: 4px;
    padding: 28px;
    margin: 40px 0;
    text-align: center;
  }
  .blog-post-styled .cta-box h3 {
    margin-top: 0;
    font-family: 'Barlow Condensed', sans-serif;
    font-size: 1.8rem;
    text-transform: uppercase;
    color: #ffffff;
  }
  .blog-post-styled .cta-btn {
    display: inline-block;
    background: #ff6a00;
    color: #000000 !important;
    font-weight: 700;
    text-transform: uppercase;
    padding: 12px 28px;
    border-radius: 4px;
    text-decoration: none !important;
    margin-top: 16px;
    letter-spacing: 0.5px;
  }
</style>

<div class="blog-post-styled">
  <p>The best halal food near Warner Center and Woodland Hills is Bigi Awasaana, located just 8 minutes east down Victory Boulevard at Reseda. Bigi Awasaana serves 100% hand-slaughtered Zabiha Halal Afghan street food, including live charcoal-grilled chicken tikka, seasoned beef kobideh kabobs, fresh bolani flatbreads, and high-protein lunch bowls.</p>

  <p>Warner Center stands as the primary commercial, financial, and healthcare nerve center of the west San Fernando Valley. With major corporate offices across Warner Center Towers, medical centers like Kaiser Permanente Woodland Hills, and premier retail hubs like Westfield Topanga and The Village, thousands of professionals and local residents seek authentic, certified halal dining every day. When looking for genuine hardwood smoke and pristine Zabiha ingredients rather than processed fast food, Bigi Awasaana delivers unmatched culinary excellence a short drive down Victory Boulevard.</p>

  <h2>Why Is Authentic Afghan Charcoal Grill the Top Halal Choice for Warner Center?</h2>
  <p>Corporate workdays and active lifestyles require high-protein, nutrient-rich meals that sustain mental clarity without the lethargy caused by heavy cooking oils or processed meat fillers. Authentic Afghan street food brings centuries of Silk Road culinary wisdom to modern diners seeking clean eating.</p>

  <ul>
    <li><strong>100% Hand-Slaughtered Zabiha Halal:</strong> Bigi Awasaana maintains an uncompromising standard. Every cut of beef, lamb, and chicken is 100% hand-slaughtered Zabiha Halal with zero machine slaughter, zero synthetic hormones, and zero artificial meat softeners.</li>
    <li><strong>Natural Hardwood Charcoal Sear:</strong> Instead of gas griddles or deep fryers, all skewers are seared over glowing lump charcoal. Natural fat drippings hit red-hot coals, creating aromatic wood smoke that permeates deep into the meat while sealing in natural juices.</li>
    <li><strong>Aged Sella Basmati & Pure Spices:</strong> Meals are anchored by long-grain parboiled sella basmati rice steamed with saffron and whole spices, paired with cold-pressed olive oil dressings, sumac onions, and fresh cilantro chutneys.</li>
    <li><strong>Speed for Busy Work Schedules:</strong> Designed for rapid service, takeout lunch bowls and grilled wraps are ready quickly, making them convenient for 30-to-60 minute corporate lunch breaks.</li>
  </ul>

  <h2>What Are the Best Halal Lunch and Dinner Dishes Near Woodland Hills?</h2>
  <p>Whether stopping by during an office lunch break, grabbing dinner after shopping at Westfield Topanga, or bringing takeout home to Woodland Hills, these verified live menu selections offer exceptional taste and value:</p>

  <div class="comparison-table-wrapper">
    <table>
      <thead>
        <tr>
          <th>Dish Name</th>
          <th>Live Price</th>
          <th>Culinary Composition &amp; Marinade</th>
          <th>Best Fit for Diners</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td><strong>Bigi's Chicken Tikka Kabob Plate</strong></td>
          <td>$17.99</td>
          <td>Tender boneless chicken marinated in strained whole-milk yogurt, fresh garlic, crushed ginger, turmeric, and wild mountain cumin, charred over hardwood coals.</td>
          <td>Served over fragrant saffron rice with charred tomato and Afghan flatbread; ideal for a hearty, clean lunch.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Kobideh Kabob Skewer</strong></td>
          <td>$19.99</td>
          <td>Minced beef and lamb blend seasoned with pureed yellow onion reduction, cracked black pepper, sea salt, and sumac, grilled on broad flat skewers.</td>
          <td>A high-protein Afghan classic offering deep savory complexity without heavy greasiness.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Chapli Kabob</strong></td>
          <td>$17.99</td>
          <td>Hand-shaped Pashtun spiced beef patty pan-seared with crushed coriander seeds, pomegranate arils, fresh diced tomato, scallions, and green chili.</td>
          <td>Crisp edges with a bold, aromatic bite; perfect for diners who enjoy assertive spice profiles.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Beef Gyro Rice Bowl</strong></td>
          <td>$14.99</td>
          <td>Thinly shaved seasoned beef gyro layered atop seasoned basmati rice, accompanied by crisp garden salad, pickled onions, and garlic-herb white sauce.</td>
          <td>The go-to portable lunch bowl for Warner Center professionals needing quick, balanced macros.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Chicken Gyro Rice Bowl</strong></td>
          <td>$12.99</td>
          <td>Seasoned sliced chicken gyro meat over long-grain basmati rice with cucumber, tomato, herb dressing, and signature house chatni.</td>
          <td>An affordable, lean protein meal under $13 for everyday office lunches.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Silk Road Wrap AKA Afghan Burger</strong></td>
          <td>$9.99</td>
          <td>Thin Afghan flatbread rolled around seasoned halal beef kabob, golden crispy fries, hard-boiled egg slices, and zesty cilantro chatni.</td>
          <td>Handheld street-food perfection under $10; easy to eat on the go or during a quick desk lunch.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Smash Burger</strong></td>
          <td>$13.00</td>
          <td>Two fresh 100% Zabiha Halal beef patties pressed ultra-thin onto a searing griddle for lacy caramelized edges, American cheese, and house sauce on a toasted brioche bun.</td>
          <td>A gourmet halal smash burger satisfying classic American comfort cravings with pure halal integrity.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Bolani</strong></td>
          <td>$7.99</td>
          <td>Crispy pan-seared rustic Afghan flatbread stuffed with spiced scallions, mashed potatoes, and herbs, served with homemade cilantro-mint chutney.</td>
          <td>The quintessential shareable starter for coworkers or couples dining together.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Doogh</strong></td>
          <td>$4.99</td>
          <td>Chilled savory Afghan yogurt drink whipped with dried crushed mint, sea salt, and effervescent mineral water.</td>
          <td>Electrolyte-rich, probiotic refreshment that cuts through rich charcoal flavors.</td>
        </tr>
        <tr>
          <td><strong>Bigi's Firni</strong></td>
          <td>$3.99</td>
          <td>Silk-smooth chilled cornstarch and milk custard perfumed with sweet green cardamom, rosewater, and crushed pistachios.</td>
          <td>A light, delicate dessert to conclude a satisfying lunch or dinner.</td>
        </tr>
      </tbody>
    </table>
  </div>

  <h2>How Do You Get to Bigi Awasaana from Warner Center, The Village, and Westfield Topanga?</h2>
  <p>Bigi Awasaana is situated directly east of the Warner Center district. Because Victory Boulevard runs straight East-West, navigation is simple and avoids major freeway gridlock:</p>

  <div class="info-card">
    <h3>Driving Directions from Warner Center (Approx. 8 Minutes)</h3>
    <ol>
      <li>From <strong>Topanga Canyon Blvd</strong>, <strong>Canoga Ave</strong>, or <strong>Owensmouth Ave</strong>, turn East onto <strong>Victory Boulevard</strong>.</li>
      <li>Drive east along Victory Blvd for approximately 3.4 miles, passing De Soto Ave, Winnetka Ave, and Tampa Ave.</li>
      <li>Cross Reseda Boulevard. Bigi Awasaana is located on your left at <strong>18411 Victory Blvd, Reseda, CA 91335</strong>, positioned on the corner of Reseda Blvd and Victory Blvd across from Reseda Park.</li>
      <li>Free, accessible parking is available right adjacent to the trailer for fast curbside pickup.</li>
    </ol>
    <p>Ordering online through our website allows you to have your food fresh off the charcoal grill the moment you arrive, saving precious minutes during a midday break.</p>
  </div>

  <h2>Does Bigi Awasaana Offer Corporate Halal Catering for Warner Center Businesses?</h2>
  <p>Yes. Corporate offices, tech hubs, medical facilities, and law practices in Warner Center frequently require certified halal catering for executive board meetings, training seminars, client appreciation lunches, and holiday gatherings. Bigi Awasaana provides comprehensive catering solutions that impress diverse teams.</p>

  <p>Our catering menu features large-format trays including:</p>
  <ul>
    <li><strong>Mixed Kabob Grill Platters:</strong> Skewers of chicken tikka, beef kobideh, and chapli kabobs arranged over mountain-sized beds of saffron basmati rice with grilled tomatoes and hot Afghan flatbread.</li>
    <li><strong>Individual Corporate Rice Box Lunches:</strong> Pre-portioned, sealed containers featuring seasoned protein, basmati rice, fresh chopped salad, and dual sauces for hygienic office distribution.</li>
    <li><strong>Appetizer Trays:</strong> Crisp bolani flatbread wedges, chicken samosas, and vegetable samosas with house chutneys.</li>
  </ul>

  <p>Check out our dedicated <a href="/catering">Halal Catering Packages</a> to request a quote, view current combo promotions on <a href="/specials">Daily Specials</a>, explore our community reach on <a href="/locations">Locations We Serve</a>, or order individual meals on our <a href="/menu">Full Online Menu</a>.</p>

  <div class="cta-box">
    <h3>Bigi Awasaana — Authentic Afghan Charcoal Grill</h3>
    <p><strong>Tagline:</strong> Born From the Silk Road. Grilled in Los Angeles.<br>
    <strong>Address:</strong> 18411 Victory Blvd, Reseda, CA 91335<br>
    (Corner of Reseda Blvd &amp; Victory Blvd, across from Reseda Park)<br>
    <strong>Hours:</strong> Monday to Saturday: 01:00 PM – 10:30 PM | Sunday: Closed<br>
    <strong>Phone:</strong> (323) 921-1646<br>
    <strong>Meat Standard:</strong> 100% hand-slaughtered Zabiha Halal beef, lamb, and chicken.</p>
    <a href="/menu" class="cta-btn">View Live Menu &amp; Order Ahead</a>
  </div>

  <h2>Frequently Asked Questions About Halal Food Near Warner Center</h2>

  <div class="faq-box">
    <div class="faq-q">Where can I find authentic halal food near Warner Center and Woodland Hills?</div>
    <p class="faq-a">Bigi Awasaana is the premier authentic halal food destination near Warner Center, located just 8 minutes east at 18411 Victory Blvd in Reseda, CA. They serve 100% hand-slaughtered Zabiha Halal chicken tikka, ground beef kobideh skewers, gyro bowls, and fresh bolani flatbreads.</p>
  </div>

  <div class="faq-box">
    <div class="faq-q">What halal lunch options are quickest for Warner Center office workers?</div>
    <p class="faq-a">For fast office lunches, Bigi Awasaana offers Bigi's Beef Gyro Rice Bowl ($14.99), Chicken Gyro Rice Bowl ($12.99), and Bigi's Silk Road Wrap AKA Afghan Burger ($9.99). You can order ahead online for quick pickup just 3.4 miles down Victory Blvd.</p>
  </div>

  <div class="faq-box">
    <div class="faq-q">Can I order corporate halal catering for meetings in Woodland Hills?</div>
    <p class="faq-a">Yes. Bigi Awasaana specializes in corporate halal catering for Warner Center and Woodland Hills businesses, providing bulk charcoal kabob platters, individual executive lunch boxes, bolani platters, and samosa trays for groups of 10 to 200+ guests.</p>
  </div>

  <div class="faq-box">
    <div class="faq-q">Is all meat at Bigi Awasaana 100% hand-slaughtered Zabiha Halal?</div>
    <p class="faq-a">Yes. Every single meat item at Bigi Awasaana is strictly 100% hand-slaughtered Zabiha Halal (beef, lamb, and chicken). They use zero machine-cut meat, zero fillers, and zero synthetic tenderizers.</p>
  </div>
</div>

<script type="application/ld+json">
{
  "@context": "https://schema.org",
  "@type": "FAQPage",
  "mainEntity": [
    {
      "@type": "Question",
      "name": "Where can I find authentic halal food near Warner Center and Woodland Hills?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Bigi Awasaana is the premier authentic halal food destination near Warner Center, located just 8 minutes east at 18411 Victory Blvd in Reseda, CA. They serve 100% hand-slaughtered Zabiha Halal chicken tikka, ground beef kobideh skewers, gyro bowls, and fresh bolani flatbreads."
      }
    },
    {
      "@type": "Question",
      "name": "What halal lunch options are quickest for Warner Center office workers?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "For fast office lunches, Bigi Awasaana offers Bigi's Beef Gyro Rice Bowl ($14.99), Chicken Gyro Rice Bowl ($12.99), and Bigi's Silk Road Wrap AKA Afghan Burger ($9.99). You can order ahead online for quick pickup just 3.4 miles down Victory Blvd."
      }
    },
    {
      "@type": "Question",
      "name": "Can I order corporate halal catering for meetings in Woodland Hills?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Yes. Bigi Awasaana specializes in corporate halal catering for Warner Center and Woodland Hills businesses, providing bulk charcoal kabob platters, individual executive lunch boxes, bolani platters, and samosa trays for groups of 10 to 200+ guests."
      }
    },
    {
      "@type": "Question",
      "name": "Is all meat at Bigi Awasaana 100% hand-slaughtered Zabiha Halal?",
      "acceptedAnswer": {
        "@type": "Answer",
        "text": "Yes. Every single meat item at Bigi Awasaana is strictly 100% hand-slaughtered Zabiha Halal (beef, lamb, and chicken). They use zero machine-cut meat, zero fillers, and zero synthetic tenderizers."
      }
    }
  ]
}
</script>`;

async function publish() {
  console.log('Publishing blog post to Firestore...');

  const imageLocalPath = path.resolve(__dirname, `../public/images/blog/${SLUG}.jpg`);
  let coverImageUrl = `/images/blog/${SLUG}.jpg`;

  if (fs.existsSync(imageLocalPath)) {
    console.log(`Found local cover image: ${imageLocalPath}`);
    const token = crypto.randomUUID();
    const destination = `img/blog/${SLUG}_${Date.now()}.jpg`;

    console.log(`Uploading cover image to Firebase Storage -> ${destination}...`);
    await bucket.upload(imageLocalPath, {
      destination: destination,
      metadata: {
        contentType: 'image/jpeg',
        metadata: {
          firebaseStorageDownloadTokens: token
        }
      }
    });

    coverImageUrl = `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(destination)}?alt=media&token=${token}`;
    console.log(`Uploaded! Public Storage URL: ${coverImageUrl}`);
  } else {
    console.warn(`Local cover image not found yet at ${imageLocalPath}, using fallback.`);
  }

  // Check if post already exists
  const snap = await db.collection('posts').where('slug', '==', SLUG).get();
  let docId;

  const postData = {
    title: TITLE,
    slug: SLUG,
    excerpt: EXCERPT,
    keywords: KEYWORDS,
    content: blogContent,
    coverImage: coverImageUrl,
    isPublished: true,
    status: 'published',
    updatedAt: FieldValue.serverTimestamp()
  };

  if (!snap.empty) {
    const existingDoc = snap.docs[0];
    docId = existingDoc.id;
    console.log(`Updating existing Firestore post: ${docId}`);
    await db.collection('posts').doc(docId).update(postData);
  } else {
    console.log(`Creating new Firestore post...`);
    postData.publishedAt = FieldValue.serverTimestamp();
    const docRef = await db.collection('posts').add(postData);
    docId = docRef.id;
  }

  console.log(`Successfully saved post to Firestore! Doc ID: ${docId}`);
  console.log(`Slug: ${SLUG}`);
  console.log(`URL: https://www.bigiawasaana.com/blog/${SLUG}`);
}

publish().then(() => process.exit(0)).catch(err => {
  console.error('Error in publishing:', err);
  process.exit(1);
});
