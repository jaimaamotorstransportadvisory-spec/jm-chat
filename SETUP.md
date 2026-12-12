# JM Team Chat: one-time setup (about 10 minutes)

You only do this once. It is free. No card is needed.

## 1. Make a free Supabase account
1. On a computer, open **supabase.com** and tap **Start your project**.
2. Sign in with your Google account.
3. Tap **New project**.
   - Name: `jm-chat`
   - Database password: tap **Generate a password** (you will not need it again)
   - Region: **Mumbai (ap-south-1)**
4. Tap **Create new project** and wait about 2 minutes.

## 2. Create the chat tables
1. In the left menu tap **SQL Editor**, then **New query**.
2. Paste everything from `setup.sql` (Claude will send it), then tap **Run**.
3. You should see "Success. No rows returned".

## 3. Turn off email confirmation (staff log in with mobile number)
1. Left menu: **Authentication**, then **Sign In / Providers** (or **Providers**), then **Email**.
2. Turn **Confirm email** OFF and tap **Save**.

## 4. Send two values to Claude
1. Left menu: **Project Settings**, then **API** (or **Data API** / **API Keys**).
2. Copy **Project URL** (looks like `https://abcd1234.supabase.co`).
3. Copy the **anon public** key (a long text starting with `eyJ`, or `sb_publishable_`).
4. Paste both in the chat thread. These two are safe to share. **Never** share the `service_role` / secret key.

## 5. First login
- After Claude puts the app online, open the link and choose **New staff**.
- **The first person to sign up becomes the Owner**, so you must sign up first.
- After that, staff sign up and you approve them from **Menu > Staff list**.

## Good to know
- Free plan has 1 GB for files. Photos are made smaller automatically (about 300 KB each), so that is roughly 3,000 photos plus PDFs. Later we can move old files to your Google Drive.
- A free project goes to sleep after 7 days with zero use. With daily staff use this will not happen.
- Messages cannot be edited or deleted by staff, so the record stays complete.
