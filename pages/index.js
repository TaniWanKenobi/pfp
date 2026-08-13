import Head from 'next/head'
import styles from '../styles/Home.module.css'
import { useState, useEffect } from 'react'
import { shrinkImage } from '../lib/shrink-image'

export default function Home() {
  const [lastLocation, setLastLocation] = useState(null);
  const [password, setPassword] = useState('');
  const [showPasswordInput, setShowPasswordInput] = useState(false);
  const [uploadStatus, setUploadStatus] = useState(null);

  const handleAddImage = async (e) => {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file) return;
    if (!password) {
      setUploadStatus('type the password first, then pick a file');
      input.value = '';
      return;
    }
    let body = file;
    let contentType = file.type || 'application/octet-stream';
    let name = file.name;
    if (file.size > 4.4 * 1024 * 1024) {
      setUploadStatus(`${file.name} is ${(file.size / 1024 / 1024).toFixed(1)}MB — auto-resizing it to fit...`);
      try {
        const shrunk = await shrinkImage(file, 4.4 * 1024 * 1024);
        if (!shrunk) {
          setUploadStatus(`couldn't shrink ${file.name} enough — resize it manually and try again`);
          input.value = '';
          return;
        }
        body = shrunk;
        contentType = 'image/jpeg';
        name = name.replace(/\.[^.]*$/, '') + '.jpg';
      } catch {
        setUploadStatus(`couldn't read ${file.name} for resizing — it may not be a valid image`);
        input.value = '';
        return;
      }
    }
    setUploadStatus(`uploading ${name}...`);
    try {
      const res = await fetch(`/api/add-image?filename=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
          'x-auth-key': password,
          'content-type': contentType,
        },
        body,
      });
      let data = null;
      try { data = await res.json(); } catch { /* not JSON */ }
      setUploadStatus(res.ok
        ? `✅ added ${data.name} — pool now has ${data.count} image(s)`
        : ((data && data.message) || `upload failed (HTTP ${res.status}) — try again in a moment`));
    } catch {
      setUploadStatus('couldn\'t reach the server — check your internet connection and try again');
    }
    input.value = '';
  };

  useEffect(() => {
    fetch('/api/last-changer')
      .then(res => res.json())
      .then(data => setLastLocation(data.location))
      .catch(() => setLastLocation(null));
    // opportunistic heartbeat: if an auto-rotation is overdue, this visit triggers it
    fetch('/api/tick').catch(() => {});
  }, []);

  const handleBypassSubmit = (e) => {
    e.preventDefault();
    if (password) {
      window.location.href = `/api/set-profile?bypass=${encodeURIComponent(password)}`;
    }
  };

  return (
    <div className={styles.container}>
      <Head>
        <title>tanishq's pfp</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <main className={styles.main}>
        <img src='/api/current/' className={styles.avatar} />
        <h1 className={styles.title + ' header-title-name'}>
          tanishq
        </h1>
        {lastLocation && (
          <p style={{ marginBottom: '2rem', color: '#666' }}>
            pfp last changed via <strong>{lastLocation}</strong>
          </p>
        )}
        <div className={styles.grid}>
          <a
            href={"/api/photo" }
            className={styles.card + ' post'}
          >
            <h3>pull a random image &rarr;</h3>
            <p>idk why you want ts but you can have it</p>
          </a>
        </div>
        <div style={{ marginTop: '1rem', textAlign: 'center' }}>
          {!showPasswordInput ? (
            <button 
              onClick={() => setShowPasswordInput(true)}
              style={{
                background: 'transparent',
                border: '1px solid #333',
                color: '#888',
                padding: '0.5rem 1rem',
                borderRadius: '5px',
                cursor: 'pointer',
                fontSize: '0.9rem'
              }}
            >
              change my pfp? (owner only)
            </button>
          ) : (
            <div>
            <form onSubmit={handleBypassSubmit} style={{ display: 'flex', gap: '0.5rem', justifyContent: 'center', alignItems: 'center' }}>
              <input
                type="password"
                placeholder="enter password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{
                  background: '#252525',
                  border: '1px solid #333',
                  color: '#e0e0e0',
                  padding: '0.5rem',
                  borderRadius: '5px',
                  fontSize: '0.9rem'
                }}
              />
              <button
                type="submit"
                style={{
                  background: '#ec3750',
                  border: 'none',
                  color: 'white',
                  padding: '0.5rem 1rem',
                  borderRadius: '5px',
                  cursor: 'pointer',
                  fontSize: '0.9rem'
                }}
              >
                go
              </button>
              <button
                type="button"
                onClick={() => setShowPasswordInput(false)}
                style={{
                  background: 'transparent',
                  border: '1px solid #333',
                  color: '#888',
                  padding: '0.5rem 1rem',
                  borderRadius: '5px',
                  cursor: 'pointer',
                  fontSize: '0.9rem'
                }}
              >
                cancel
              </button>
            </form>
            <div style={{ marginTop: '0.75rem', display: 'flex', gap: '0.5rem', justifyContent: 'center', alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ color: '#888', fontSize: '0.9rem' }}>
                add image to pool:{' '}
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleAddImage}
                  style={{ color: '#888', fontSize: '0.85rem' }}
                />
              </label>
            </div>
            {uploadStatus && (
              <p style={{ marginTop: '0.5rem', color: '#888', fontSize: '0.85rem' }}>{uploadStatus}</p>
            )}
            </div>
          )}
        </div>
      </main>
      <footer className={styles.footer}>
        <a href="https://github.com/TaniWanKenobi/pfp">source code here</a>
        {' • '}
        <a href="/privacy">privacy policy</a>
        {' • '}
        <a href="/admin">admin</a>
      </footer>
    </div>
  );
}