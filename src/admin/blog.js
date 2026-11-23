import { compressImage } from './menu.js';
import { showToast } from './orders.js';
import { db } from '../firebase.js';
import { storage } from '../storage.js';
import { collection, query, orderBy, onSnapshot, doc, updateDoc, addDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app } from '../firebase.js';
import { iconSparkle } from '../icons.js';
import '../lib/button-utils.js';

window.quill = null;
export let loadBlogPosts = () => {};

export function initBlogAdmin() {
  if (window._blogAdminInit) return;
  window._blogAdminInit = true;

  // Wait for Quill to be available
  const initQuill = setInterval(() => {
    if (window.Quill) {
      clearInterval(initQuill);
      window.quill = new window.Quill('#quill-editor', {
        theme: 'snow',
        modules: {
          toolbar: [
            [{ 'header': [1, 2, 3, 4, 5, 6, false] }],
            [{ 'font': [] }],
            [{ 'color': [] }, { 'background': [] }],
            ['bold', 'italic', 'underline', 'strike'],
            [{ 'align': [] }],
            [{ 'list': 'ordered'}, { 'list': 'bullet' }],
            [{ 'indent': '-1'}, { 'indent': '+1' }],
            ['blockquote', 'code-block'],
            [{ 'script': 'sub'}, { 'script': 'super' }],
            ['link', 'image', 'video'],
            ['clean']
          ]
        }
      });

      // Custom image handler
      window.quill.getModule('toolbar').addHandler('image', () => {
        const input = document.createElement('input');
        input.setAttribute('type', 'file');
        input.setAttribute('accept', 'image/*');
        input.click();

        input.onchange = async () => {
          const file = input.files[0];
          if (!file) return;
          try {
            const altText = prompt("Enter an image description for SEO (e.g. 'Halal chicken tikka kebab'):");
            if (!altText) {
              alert("SEO Warning: Image description is required to rank on Google Images.");
              return; // cancel upload if no alt text to force good SEO habits
            }
            
            // Re-use our compressImage logic
            const compressedFile = await compressImage(file, 1024);
            const storageRef = ref(storage, `img/blog/${Date.now()}_${compressedFile.name}`);
            await uploadBytes(storageRef, compressedFile);
            const url = await getDownloadURL(storageRef);
            
            const range = window.quill.getSelection();
            window.quill.insertEmbed(range.index, 'image', url);
            
            // Apply alt attribute to the newly inserted image
            setTimeout(() => {
              const images = document.querySelectorAll('#window.quill-editor img');
              images.forEach(img => {
                if (img.src === url) {
                  img.setAttribute('alt', altText);
                }
              });
            }, 100);
            
          } catch (e) {
            console.error(e);
            showToast('Image upload failed');
          }
        };
      });
    }
  }, 100);



  const addPostBtn = document.getElementById('add-post-btn');
  const cancelPostBtn = document.getElementById('cancel-post-btn');
  const blogEditorSection = document.getElementById('blog-editor-section');
  const blogList = document.getElementById('blog-list');
  const postCoverImage = document.getElementById('post-cover-image');
  let currentCoverUrl = '';

  addPostBtn?.addEventListener('click', () => {
    
    document.getElementById('post-title').value = '';
    document.getElementById('post-slug').value = '';
    document.getElementById('post-excerpt').value = '';
    document.getElementById('post-published').value = 'false';
    document.getElementById('blog-save-status').textContent = 'Draft in Progress';

    document.getElementById('post-id').value = '';
    document.getElementById('post-keywords').value = '';
    document.getElementById('post-cover-preview').innerHTML = '';
    currentCoverUrl = '';
    if(window.quill) window.quill.root.innerHTML = '';
    blogEditorSection.style.display = 'flex'; document.body.style.overflow = 'hidden';
    
  });

  cancelPostBtn?.addEventListener('click', () => {
    blogEditorSection.style.display = 'none'; document.body.style.overflow = '';
  });

  const generateBtn = document.getElementById('generate-ai-blog-btn');
  generateBtn?.addEventListener('click', async () => {
    const topic = prompt("Enter a topic for the blog post (e.g. 'Best Halal Burger in SFV'):");
    if (!topic) return;

    generateBtn.disabled = true;
    window.setButtonLoading(generateBtn, true, 'Generating with AI...');
    
    try {
      showToast('Generating AI blog post. This may take 10-20 seconds...');
      const generateSeoBlog = httpsCallable(getFunctions(app), 'generateSeoBlog');
      const res = await generateSeoBlog({ topic });
      const data = res.data;
      
      document.getElementById('post-id').value = '';
      document.getElementById('post-title').value = data.title || '';
      document.getElementById('post-slug').value = ''; 
      document.getElementById('post-excerpt').value = data.excerpt || '';
      document.getElementById('post-keywords').value = data.keywords || '';
      document.getElementById('post-published').value = 'false';
      currentCoverUrl = '';
      document.getElementById('post-cover-preview').innerHTML = '';
      if(window.quill) window.quill.root.innerHTML = data.content || '';
      
      blogEditorSection.style.display = 'flex'; document.body.style.overflow = 'hidden';
      
      showToast('Blog generated successfully! Review and add an image.');
    } catch (err) {
      console.error(err);
      alert('Failed to generate blog: ' + err.message);
    } finally {
      generateBtn.disabled = false;
      window.setButtonLoading(generateBtn, false);
    }
  });

  postCoverImage?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    document.getElementById('post-cover-preview').innerHTML = 'Compressing & uploading...';
    try {
      const compressedFile = await compressImage(file, 1200);
      const storageRef = ref(storage, `img/blog/${Date.now()}_${compressedFile.name}`);
      await uploadBytes(storageRef, compressedFile);
      currentCoverUrl = await getDownloadURL(storageRef);
      document.getElementById('post-cover-preview').innerHTML = `<img src="${currentCoverUrl}" style="height: 100px; border-radius: 4px;">`;
    } catch (err) {
      console.error(err);
      document.getElementById('post-cover-preview').innerHTML = '<span style="color:red">Upload failed</span>';
    }
  });

  
  const saveDraftBtn = document.getElementById('save-draft-btn');
  const publishPostBtn = document.getElementById('publish-post-btn');
  
  const savePost = async (isPublished) => {
    const id = document.getElementById('post-id').value;
    const title = document.getElementById('post-title').value.trim();
    if (!title) {
      alert("Title is required!");
      return;
    }

    let slug = document.getElementById('post-slug').value.trim();
    if (!slug) slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const excerpt = document.getElementById('post-excerpt').value.trim();
    const keywords = document.getElementById('post-keywords').value.trim();
    const editorContent = window.quill ? window.quill.root.innerHTML : '';
    
    // Hidden published checkbox state update
    document.getElementById('post-published').value = isPublished ? 'true' : 'false';

    const postData = {
      title,
      slug,
      excerpt,
      keywords,
      content: editorContent,
      coverImage: currentCoverUrl,
      isPublished,
      updatedAt: serverTimestamp()
    };

    document.getElementById('blog-save-status').textContent = 'Saving...';

    try {
      if (id) {
        await updateDoc(doc(db, 'posts', id), postData);
        showToast('Post updated!');
      } else {
        postData.publishedAt = isPublished ? serverTimestamp() : null;
        const newDoc = await addDoc(collection(db, 'posts'), postData);
        document.getElementById('post-id').value = newDoc.id;
        showToast('Post created!');
      }
      document.getElementById('blog-save-status').textContent = isPublished ? 'Published' : 'Saved Draft';
      loadBlogPosts();
      
      // If we clicked publish, close the composer automatically
      if (isPublished) {
        blogEditorSection.style.display = 'none'; document.body.style.overflow = '';
      }
    } catch (err) {
      console.error(err);
      showToast('Error saving post');
      document.getElementById('blog-save-status').textContent = 'Error Saving';
    }
  };

  saveDraftBtn?.addEventListener('click', () => savePost(false));
  publishPostBtn?.addEventListener('click', () => savePost(true));


  // Auto-generate slug from title if empty
  document.getElementById('post-title')?.addEventListener('input', (e) => {
    const slugInput = document.getElementById('post-slug');
    if (!document.getElementById('post-id').value && (!slugInput.value || slugInput.dataset.auto === 'true')) {
      slugInput.value = e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
      slugInput.dataset.auto = 'true';
    }
  });
  document.getElementById('post-slug')?.addEventListener('input', (e) => {
    e.target.dataset.auto = 'false';
  });

  let currentBlogFilter = 'live';
  let cachedBlogPosts = [];

  const filterTabsContainer = document.getElementById('blog-filter-tabs');
  if (filterTabsContainer) {
    filterTabsContainer.querySelectorAll('.blog-filter-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        filterTabsContainer.querySelectorAll('.blog-filter-tab').forEach(t => {
          t.classList.remove('active');
          t.style.borderColor = 'var(--border-admin)';
          t.style.background = 'transparent';
          t.style.color = 'var(--text-muted)';
        });
        tab.classList.add('active');
        tab.style.borderColor = 'var(--accent)';
        tab.style.background = 'var(--surface-admin)';
        tab.style.color = 'var(--text-main)';
        currentBlogFilter = tab.dataset.filter || 'live';
        renderFilteredBlogPosts();
      });
    });
  }

  function renderFilteredBlogPosts() {
    if (!blogList) return;
    blogList.innerHTML = '';

    const livePosts = cachedBlogPosts.filter(p => p.data.isPublished && p.data.status !== 'redirected');
    const draftPosts = cachedBlogPosts.filter(p => !p.data.isPublished && p.data.status !== 'redirected');
    const redirectedPosts = cachedBlogPosts.filter(p => p.data.status === 'redirected');

    const liveCountEl = document.getElementById('blog-count-live');
    if (liveCountEl) liveCountEl.textContent = livePosts.length;
    const draftCountEl = document.getElementById('blog-count-draft');
    if (draftCountEl) draftCountEl.textContent = draftPosts.length;
    const redCountEl = document.getElementById('blog-count-redirected');
    if (redCountEl) redCountEl.textContent = redirectedPosts.length;

    let displayPosts = livePosts;
    if (currentBlogFilter === 'draft') displayPosts = draftPosts;
    else if (currentBlogFilter === 'redirected') displayPosts = redirectedPosts;

    if (displayPosts.length === 0) {
      blogList.innerHTML = '<div style="grid-column: 1 / -1; padding: 40px; text-align: center; color: var(--text-muted); background: var(--surface-admin); border: 1px dashed var(--border-admin); border-radius: 4px;">No posts in this view.</div>';
      return;
    }

    displayPosts.forEach(({ id, data: post }) => {
      const isRedirected = post.status === 'redirected';
      const card = document.createElement('div');
      card.className = 'crm-card';
      card.style.display = 'flex';
      card.style.flexDirection = 'column';
      card.style.border = isRedirected ? '1px dashed var(--border-admin)' : '1px solid var(--border-admin)';
      card.style.opacity = isRedirected ? '0.85' : '1';

      let redirectNotice = '';
      if (isRedirected) {
        redirectNotice = `
          <div style="background: rgba(255, 170, 0, 0.08); border: 1px solid rgba(255, 170, 0, 0.25); border-radius: 4px; padding: 8px 12px; margin-bottom: 12px; font-size: 12px; color: var(--text-main);">
            <div style="font-weight: 700; color: #ffaa00; text-transform: uppercase; font-size: 11px; margin-bottom: 2px;">301 Permanent Redirect (Merged)</div>
            <div>Routes to: <strong style="color: var(--accent);">${post.redirectUrl || '/blog/' + (post.targetSlug || '')}</strong></div>
            <div style="color: var(--text-muted); font-size: 11px; margin-top: 2px;">Preserves Google search rankings and prevents duplicate topic cannibalization.</div>
          </div>
        `;
      }

      card.innerHTML = `
        ${post.coverImage ? `<img src="${post.coverImage}" alt="" style="width: 100%; height: 140px; object-fit: cover; border-radius: 4px; margin-bottom: 16px;">` : ''}
        ${redirectNotice}
        <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; gap: 8px;">
          <h3 style="margin: 0; font-size: 1.15rem; color: var(--text-main);">${post.title}</h3>
          <span class="crm-badge ${isRedirected ? 'status-neutral' : (post.isPublished ? 'status-success' : 'status-warning')}">
            ${isRedirected ? '301 Redirect' : (post.isPublished ? 'Live' : 'Draft')}
          </span>
        </div>
        <div style="font-size: 11px; font-family: monospace; color: var(--accent); margin-bottom: 8px;">/blog/${post.slug || id}</div>
        <p style="color: var(--text-muted); font-size: 0.88rem; flex-grow: 1; line-height: 1.5;">${post.excerpt || 'No excerpt available.'}</p>
        <div style="display: flex; justify-content: space-between; margin-top: 16px; border-top: 1px solid var(--border-admin); padding-top: 16px; align-items: center;">
          <div style="display: flex; gap: 8px;">
            ${!isRedirected ? '<button class="btn-outline btn-small edit-post-btn" style="padding: 4px 12px; font-size: 0.85rem;">Edit</button>' : ''}
            <a href="/blog/${post.slug || id}" target="_blank" rel="noopener" class="btn-outline btn-small" style="padding: 4px 10px; font-size: 0.85rem; text-decoration: none;">View</a>
          </div>
          <button class="btn-outline btn-small delete-post-btn" style="padding: 4px 10px; font-size: 0.85rem; border-color: #ff4d4d; color: #ff4d4d;">Delete</button>
        </div>
      `;

      if (!isRedirected) {
        card.querySelector('.edit-post-btn')?.addEventListener('click', () => {
          document.getElementById('post-id').value = id;
          document.getElementById('post-title').value = post.title || '';
          document.getElementById('post-slug').value = post.slug || '';
          document.getElementById('post-excerpt').value = post.excerpt || '';
          document.getElementById('post-keywords').value = post.keywords || '';
          document.getElementById('post-published').value = post.isPublished ? 'true' : 'false';
          currentCoverUrl = post.coverImage || '';
          if (currentCoverUrl) {
            document.getElementById('post-cover-preview').innerHTML = `<img src="${currentCoverUrl}" style="height: 100px; border-radius: 4px;">`;
          } else {
            document.getElementById('post-cover-preview').innerHTML = '';
          }
          if (window.quill) window.quill.root.innerHTML = post.content || '';
          
          blogEditorSection.style.display = 'flex';
          document.body.style.overflow = 'hidden';
        });
      }

      card.querySelector('.delete-post-btn').addEventListener('click', async () => {
        if (confirm(`Are you sure you want to delete "${post.title}"?`)) {
          await deleteDoc(doc(db, 'posts', id));
          showToast('Post removed from database');
        }
      });

      blogList.appendChild(card);
    });
  }

  loadBlogPosts = function() {
    if (!blogList) return;
    const q = query(collection(db, 'posts'), orderBy('updatedAt', 'desc'));
    onSnapshot(q, (snapshot) => {
      cachedBlogPosts = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        data: docSnap.data()
      }));
      renderFilteredBlogPosts();
    }, (err) => {
      console.warn('posts listener notice:', err);
    });
  };
  window.loadBlogPosts = loadBlogPosts;

  // Load blog posts when tab is clicked
  const blogTabBtn = document.querySelector('[data-target="blog-management"]');
  if (blogTabBtn) {
    blogTabBtn.addEventListener('click', () => {
      loadBlogPosts();
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initBlogAdmin);
} else {
  initBlogAdmin();
}


