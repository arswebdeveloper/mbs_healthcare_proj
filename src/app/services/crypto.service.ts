import { Injectable } from '@angular/core';
import { apiFetch, parseApiJson } from './api-client';

interface HandshakeResponse {
  keyId: string;
  serverPublicKeyJwk: JsonWebKey;
  expiresAt: number;
}

interface EncryptedEnvelope {
  iv: string;
  ct: string;
  digest: string;
}

@Injectable({
  providedIn: 'root',
})
export class CryptoService {
  private toBase64(bytes: Uint8Array): string {
    let bin = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  private fromBase64(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async sha256Hex(text: string): Promise<string> {
    const data = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  private async deriveSharedKey(
    serverPublicKeyJwk: JsonWebKey,
    keyId: string
  ): Promise<{ aesKey: CryptoKey; clientPubJwk: JsonWebKey }> {
    const clientPair = await window.crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    );

    const serverPubKey = await window.crypto.subtle.importKey(
      'jwk',
      serverPublicKeyJwk,
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    );

    const sharedBits = await window.crypto.subtle.deriveBits(
      { name: 'ECDH', public: serverPubKey },
      clientPair.privateKey,
      256
    );

    const contextBytes = new TextEncoder().encode(`|${keyId}`);
    const combined = new Uint8Array(
      sharedBits.byteLength + contextBytes.byteLength
    );
    combined.set(new Uint8Array(sharedBits), 0);
    combined.set(contextBytes, sharedBits.byteLength);

    const derivedRaw = await window.crypto.subtle.digest('SHA-256', combined);
    const aesKey = await window.crypto.subtle.importKey(
      'raw',
      derivedRaw,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    const clientPubJwk = await window.crypto.subtle.exportKey(
      'jwk',
      clientPair.publicKey
    );

    return { aesKey, clientPubJwk };
  }

  /**
   * Performs an ECDH P-256 + SHA-256 handshake and sends an AES-256-GCM
   * encrypted request envelope, then verifies and decrypts the response
   * envelope. Zero plaintext ever appears in Network Payload or Response.
   */
  async encryptedPost<T extends { ok?: boolean; message?: string }>(
    url: string,
    payload: unknown,
    csrfToken?: string | null
  ): Promise<T> {
    let hsResp: Response;
    try {
      hsResp = await apiFetch('/api/auth/handshake');
    } catch {
      throw new Error(
        'Cannot connect to MBS API server (port 3000). Please run "npm start" or "npm run server".'
      );
    }
    if (!hsResp.ok) {
      throw new Error(
        'Cannot reach MBS API server (port 3000). Please run "npm start" or "npm run server".'
      );
    }
    const hs = await parseApiJson<HandshakeResponse>(hsResp);

    const { aesKey, clientPubJwk } = await this.deriveSharedKey(
      hs.serverPublicKeyJwk,
      hs.keyId
    );

    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
    const cipherBuf = await window.crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      aesKey,
      plainBytes
    );

    const ivB64 = this.toBase64(iv);
    const ctB64 = this.toBase64(new Uint8Array(cipherBuf));
    const digest = await this.sha256Hex(`${ivB64}.${ctB64}.${hs.keyId}`);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (csrfToken) {
      headers['X-MBS-CSRF'] = csrfToken;
    }

    const resp = await apiFetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        keyId: hs.keyId,
        clientPub: clientPubJwk,
        iv: ivB64,
        ct: ctB64,
        digest,
      }),
    });

    const rawBody = await parseApiJson<EncryptedEnvelope & { error?: string }>(
      resp
    );

    if (!rawBody.iv || !rawBody.ct || !rawBody.digest) {
      throw new Error(rawBody.error || 'Server rejected encrypted request.');
    }

    const expectedRespDigest = await this.sha256Hex(
      `${rawBody.iv}.${rawBody.ct}.${hs.keyId}`
    );
    if (expectedRespDigest !== rawBody.digest) {
      throw new Error('Response integrity check failed.');
    }

    const decryptedBuf = await window.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: this.fromBase64(rawBody.iv) as BufferSource,
      },
      aesKey,
      this.fromBase64(rawBody.ct) as BufferSource
    );

    const data = JSON.parse(new TextDecoder().decode(decryptedBuf)) as T;
    if (!resp.ok || data.ok === false) {
      throw new Error(data.message || 'Authentication or access check failed.');
    }

    return data;
  }
}
