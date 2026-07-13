# Google OAuth Setup Guide for IBD Backend

This guide walks you through setting up Google OAuth credentials for the Iqbal Book Depot authentication system.

## Step 1: Create a Google Cloud Project

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Sign in with your Google account
3. Click on the project dropdown at the top (next to "Google Cloud")
4. Click "NEW PROJECT"
5. Enter project name: `Iqbal Book Depot` (or any name you prefer)
6. Click "CREATE"
7. Wait for the project to be created, then select it

## Step 2: Enable Google+ API

1. In the left sidebar, go to **APIs & Services** → **Library**
2. Search for "Google+ API" or "Google People API"
3. Click on it and click "ENABLE"
4. Wait for it to enable

## Step 3: Configure OAuth Consent Screen

1. Go to **APIs & Services** → **OAuth consent screen**
2. Choose **External** user type (unless you have Google Workspace)
3. Click "CREATE"

### Fill in the OAuth Consent Screen Form:

**App Information:**
- **App name:** `Iqbal Book Depot`
- **User support email:** Your email address
- **App logo:** (optional, skip for now)
- **Application home page:** `https://your-frontend-domain.com` (or http://localhost:3000 for testing)
- **Authorized domains:** Add your domain (e.g., `vercel.app` if using Vercel)
- **Developer contact information:** Your email address

Click "SAVE AND CONTINUE"

### Scopes Page:
- Click "ADD OR REMOVE SCOPES"
- Select these scopes:
  - `../auth/userinfo.email`
  - `../auth/userinfo.profile`
  - `openid`
- Click "UPDATE" then "SAVE AND CONTINUE"

### Test Users Page (if in Testing mode):
- Add your email and any test user emails you want to allow during development
- Click "SAVE AND CONTINUE"

## Step 4: Create OAuth Credentials

1. Go to **APIs & Services** → **Credentials**
2. Click "**+ CREATE CREDENTIALS**" at the top
3. Select "**OAuth client ID**"

### Configure OAuth Client:

**Application type:** Web application

**Name:** `IBD Web Client`

**Authorized JavaScript origins:** Add these URLs:
```
http://localhost:3000
https://your-frontend-vercel-url.vercel.app
```

**Authorized redirect URIs:** Add these URLs:
```
https://ibd-landhi-ibd-backend.hf.space/api/v1/auth/google/callback
http://localhost:5000/api/v1/auth/google/callback
```

Click "CREATE"

## Step 5: Save Your Credentials

After creating the OAuth client, you'll see a popup with:
- **Client ID:** `xxxxx.apps.googleusercontent.com`
- **Client Secret:** `xxxxx`

**IMPORTANT:** Copy both values immediately and save them securely!

## Step 6: Add Credentials to Environment Variables

Add these to your `.env` file in the backend:

```env
# Google OAuth Configuration
GOOGLE_CLIENT_ID=your-client-id-here.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret-here
GOOGLE_CALLBACK_URL=https://ibd-landhi-ibd-backend.hf.space/api/v1/auth/google/callback
```

For local development, also add the local callback URL:
```env
# For local development
GOOGLE_CALLBACK_URL=http://localhost:5000/api/v1/auth/google/callback
```

## Step 7: Update Authorized Redirect URIs (When Deploying)

When you deploy to production or change domains, remember to update the "Authorized redirect URIs" in Google Cloud Console:

1. Go to **APIs & Services** → **Credentials**
2. Click on your OAuth 2.0 Client ID
3. Add new redirect URIs for your production domains
4. Click "SAVE"

## Troubleshooting

### Error: "redirect_uri_mismatch"
- Make sure the callback URL in your `.env` exactly matches one of the "Authorized redirect URIs" in Google Cloud Console
- Check for typos, missing `/api/v1`, or http vs https

### Error: "Access blocked: This app's request is invalid"
- Make sure you've added your email as a test user in the OAuth consent screen
- Or publish your app (move from Testing to Production)

### Error: "invalid_client"
- Check that GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are correct
- Make sure there are no extra spaces or quotes in the .env file

## Publishing Your App (Optional)

By default, your app is in "Testing" mode and only accessible to test users you specify. To make it available to everyone:

1. Go to **OAuth consent screen**
2. Click "PUBLISH APP"
3. You may need to submit for verification if using sensitive scopes

For most cases, keeping it in Testing mode during development is fine.
