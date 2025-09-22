# RTX SMS Bot

A Telegram bot for SMS lookup functionality with user authorization and authentication management.

## Features

- ✅ **User Authorization System**: Only approved users can access the bot
- 👑 **Admin Controls**: Authorize/revoke users, manage API tokens  
- 📱 **Phone Number Detection**: Automatically detects and processes phone numbers in messages
- 🌐 **SMS API Integration**: Fetches SMS data from external API with persistent authentication
- 🍪 **Cookie Management**: Stores authentication cookies in database for efficient API usage
- �️ **SQLite Database**: Local storage for user authorization and session management
- 📱 Easy-to-use commands

## Setup

### 1. Install Dependencies

```bash
npm install
```

### 2. Create Your Telegram Bot

1. Message [@BotFather](https://t.me/botfather) on Telegram
2. Send `/newbot` and follow the instructions
3. Copy your bot token

### 3. Configure Environment

1. Edit the `.env` file
2. Replace `your_telegram_bot_token_here` with your actual bot token
3. Replace the admin IDs with your Telegram IDs

To find your Telegram ID:
- Message [@userinfobot](https://t.me/userinfobot) on Telegram
- It will reply with your user information including your ID

Example `.env`:
```
BOT_TOKEN=123456789:ABCdefGhIjKlMnOpQrStUvWxYz
ADMIN_IDS=123456789,987654321
DB_PATH=./bot.db
```

### 4. Run the Bot

```bash
npm start
```

or for development:

```bash
npm run dev
```

## Commands

### For Everyone
- `/start` - Welcome message and authorization status

### For Authorized Users
- `/help` - Show available commands
- `/status` - Check your authorization status
- `/info` - Get bot information

### For Admins Only
- `/authorize <user_id>` - Authorize a new user
- `/revoke <user_id>` - Revoke user authorization
- `/list` - List all authorized users

## Usage Examples

### Authorizing a User (Admin Only)
```
/authorize 123456789
```

### Revoking Authorization (Admin Only)
```
/revoke 123456789
```

## Database Schema

The bot uses SQLite with the following table structure:

```sql
CREATE TABLE authorized_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id INTEGER UNIQUE NOT NULL,
  username TEXT,
  first_name TEXT,
  last_name TEXT,
  authorized_by INTEGER,
  authorized_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

## Security Features

- Only authorized users can use bot commands
- Admin IDs are stored securely in environment variables
- Database stores authorization history
- Graceful error handling and user feedback

## Project Structure

```
telegram-bot-auth/
├── bot.js          # Main bot file
├── database.js     # Database operations
├── package.json    # Project dependencies
├── .env           # Environment configuration
├── .gitignore     # Git ignore file
└── README.md      # This file
```

## Troubleshooting

1. **Bot not responding**: Check if your bot token is correct in `.env`
2. **Authorization issues**: Verify admin IDs are correct in `.env`
3. **Database errors**: Make sure the bot has write permissions in the project directory
4. **Command not working**: Ensure you're an authorized user or admin

## License

MIT License