require('dotenv').config();
const { Telegraf } = require('telegraf');
const Database = require('./database');
const https = require('https');
const http = require('http');

// Initialize bot and database
const bot = new Telegraf(process.env.BOT_TOKEN);
const db = new Database(process.env.DB_PATH);

// Get admin IDs from environment
const ADMIN_IDS = process.env.ADMIN_IDS.split(',').map(id => parseInt(id.trim()));

// SMS API configuration
const SMS_API_EMAIL = process.env.SMS_API_EMAIL;
let SMS_API_TOKEN = process.env.SMS_API_TOKEN;

// Helper function to check if user is admin
function isAdmin(userId) {
  return ADMIN_IDS.includes(userId);
}

// Helper function to detect phone numbers without plus prefix
function detectPhoneNumber(text) {
  // Patterns for phone numbers without + prefix
  const patterns = [
    /^\d{10,15}$/, // 10-15 digits only
    /^\d{1,4}[\s-]?\d{3,4}[\s-]?\d{3,4}[\s-]?\d{3,4}$/, // With spaces or dashes
    /^\(\d{1,4}\)[\s-]?\d{3,4}[\s-]?\d{3,4}[\s-]?\d{0,4}$/, // With parentheses
    /^\d{1,4}[\s-]?\d{3,4}[\s-]?\d{3,4}$/ // Shorter format
  ];
  
  // Remove common non-digit characters for checking
  const cleanText = text.replace(/[\s\-\(\)]/g, '');
  
  // Check if it's likely a phone number
  for (const pattern of patterns) {
    if (pattern.test(text.trim()) || pattern.test(cleanText)) {
      // Additional validation: should be mostly digits
      const digitCount = cleanText.replace(/\D/g, '').length;
      const totalLength = cleanText.length;
      
      // At least 7 digits and at least 70% digits
      if (digitCount >= 7 && (digitCount / totalLength) >= 0.7) {
        return cleanText.replace(/\D/g, ''); // Return clean phone number
      }
    }
  }
  
  return false;
}

// Helper function to get valid cookies (from DB or fresh authentication)
// Helper function to validate if cookies actually work
async function validateCookies(cookies) {
  return new Promise((resolve) => {
    const testUrl = 'https://beta.full-sms.com/api/edr?number=1234567890';
    const options = {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Cookie': cookies.join('; ')
      }
    };
    
    https.get(testUrl, options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        // If we get 401, 403, or auth-related content, cookies are invalid
        if (res.statusCode === 401 || res.statusCode === 403 || 
            data.includes('login') || data.includes('auth') || data.includes('signin')) {
          resolve(false);
        } else {
          resolve(true);
        }
      });
    }).on('error', () => {
      resolve(false);
    });
  });
}

async function getValidCookies() {
  try {
    // First, clean up expired cookies
    await db.clearExpiredCookies();
    
    // Try to get active cookies from database
    const storedCookies = await db.getActiveCookies();
    if (storedCookies && storedCookies.cookies.length > 0) {
      console.log('Found stored cookies, validating...');
      
      // Validate that the stored cookies actually work
      const cookiesValid = await validateCookies(storedCookies.cookies);
      if (cookiesValid) {
        console.log('✅ Stored cookies are valid');
        console.log('Cookies created:', storedCookies.createdAt);
        console.log('Cookies expire:', storedCookies.expiresAt);
        return storedCookies.cookies;
      } else {
        console.log('❌ Stored cookies are invalid, clearing and getting fresh ones');
        await db.clearExpiredCookies();
      }
    }
    
    // No valid stored cookies, need fresh authentication
    if (!SMS_API_TOKEN) {
      throw new Error('No stored cookies and no token available for fresh authentication');
    }
    
    console.log('Getting fresh authentication cookies...');
    const freshCookies = await authenticateAndGetCookies(SMS_API_TOKEN);
    
    // Store the fresh cookies in database
    await db.storeCookies(freshCookies, SMS_API_TOKEN);
    
    return freshCookies;
  } catch (error) {
    console.error('Error getting valid cookies:', error);
    throw error;
  }
}

// Helper function to authenticate and get session cookies
async function authenticateAndGetCookies(token) {
  return new Promise((resolve, reject) => {
    if (!token || !SMS_API_EMAIL) {
      reject(new Error('Missing authentication token or email'));
      return;
    }
    
    // Step 1: Get initial session cookies from the main site
    console.log('Step 1: Getting initial session cookies...');
    https.get('https://beta.full-sms.com/', (mainRes) => {
      let initialCookies = [];
      
      if (mainRes.headers['set-cookie']) {
        initialCookies = mainRes.headers['set-cookie'].map(cookie => cookie.split(';')[0]);
        console.log('Initial cookies received:', initialCookies);
      }
      
      let mainData = '';
      mainRes.on('data', (chunk) => { mainData += chunk; });
      mainRes.on('end', () => {
        // Step 2: Use initial cookies for authentication callback
        const encodedEmail = encodeURIComponent(SMS_API_EMAIL);
        const authUrl = `https://beta.full-sms.com/api/auth/callback/email?callbackUrl=https%3A%2F%2Fbeta.full-sms.com&token=${token}&email=${encodedEmail}`;
        
        console.log('Step 2: Authenticating with initial cookies...');
        console.log('Auth URL:', authUrl);
        
        const authOptions = {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': 'https://beta.full-sms.com/',
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache'
          }
        };
        
        // Add initial cookies if we have them
        if (initialCookies.length > 0) {
          authOptions.headers['Cookie'] = initialCookies.join('; ');
        }
        
        https.get(authUrl, authOptions, (authRes) => {
          let finalCookies = [...initialCookies]; // Start with initial cookies
          
          // Add any new cookies from auth response
          if (authRes.headers['set-cookie']) {
            const newCookies = authRes.headers['set-cookie'].map(cookie => cookie.split(';')[0]);
            console.log('New authentication cookies received:', newCookies);
            
            // Merge cookies, removing duplicates
            newCookies.forEach(newCookie => {
              const cookieName = newCookie.split('=')[0];
              // Remove any existing cookie with same name
              finalCookies = finalCookies.filter(existingCookie => 
                !existingCookie.startsWith(cookieName + '=')
              );
              // Add the new cookie
              finalCookies.push(newCookie);
            });
          }
          
          let authData = '';
          authRes.on('data', (chunk) => { authData += chunk; });
          authRes.on('end', () => {
            console.log('Auth Response Status:', authRes.statusCode);
            console.log('Auth Response:', authData.substring(0, 200));
            console.log('Final cookies:', finalCookies);
            
            if (authRes.statusCode === 403) {
              reject(new Error('Token expired or invalid (403)'));
              return;
            }
            
            if (authRes.statusCode === 302 || authRes.statusCode === 301) {
              // For auth callbacks, 302 might be normal (redirect after auth)
              console.log('Received redirect - checking if authentication was successful...');
            }
            
            if (authRes.statusCode >= 400 && authRes.statusCode !== 403) {
              reject(new Error(`Authentication failed with status ${authRes.statusCode}`));
              return;
            }
            
            // Check if we have proper session cookies
            const hasSessionToken = finalCookies.some(cookie => 
              cookie.includes('session-token') || cookie.includes('next-auth')
            );
            
            if (!hasSessionToken && finalCookies.length === 0) {
              reject(new Error('No authentication cookies received - token may be invalid'));
              return;
            }
            
            resolve(finalCookies);
          });
        }).on('error', (error) => {
          console.error('Authentication request error:', error);
          reject(error);
        });
      });
    }).on('error', (error) => {
      console.error('Initial session request error:', error);
      reject(error);
    });
  });
}

// Helper function to fetch SMS data from API with cookie handling
async function fetchSMSData(phoneNumber) {
  return new Promise(async (resolve, reject) => {
    try {
      const url = `https://beta.full-sms.com/api/edr?number=${phoneNumber}`;
      
      const options = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Accept-Language': 'en-US,en;q=0.9',
          'Referer': 'https://beta.full-sms.com/',
          'Origin': 'https://beta.full-sms.com',
          'Cache-Control': 'no-cache',
          'Pragma': 'no-cache'
        }
      };
      
      // Get valid cookies (from DB or fresh authentication)
      const cookies = await getValidCookies();
      
      if (cookies.length > 0) {
        options.headers['Cookie'] = cookies.join('; ');
        console.log('Using cookies for API call');
      }
      
      https.get(url, options, (res) => {
        let data = '';
        
        res.on('data', (chunk) => {
          data += chunk;
        });
        
        res.on('end', async () => {
          try {
            console.log('API Response Status:', res.statusCode);
            console.log('API Raw Response:', data.substring(0, 500));
            
            if (res.statusCode === 401) {
              // Clear stored cookies as they're invalid
              console.log('401 error - clearing stored cookies');
              await db.clearExpiredCookies();
              reject(new Error('Token expired or invalid - API returned 401 Unauthorized'));
              return;
            }
            
            if (res.statusCode === 403) {
              reject(new Error('Token expired - admin needs to provide a new token'));
              return;
            }
            
            if (!data.trim()) {
              if (res.statusCode === 401) {
                reject(new Error('Token expired or invalid - received 401 with empty response'));
              } else {
                reject(new Error(`API returned empty response (Status: ${res.statusCode})`));
              }
              return;
            }
            
            if (data.trim().startsWith('<')) {
              if (data.includes('login') || data.includes('auth') || data.includes('signin')) {
                reject(new Error('Authentication failed - token may be expired'));
              } else {
                reject(new Error('API returned HTML error page'));
              }
              return;
            }
            
            const jsonData = JSON.parse(data);
            
            if (jsonData.error) {
              reject(new Error(`API Error: ${jsonData.error}`));
              return;
            }
            
            resolve(jsonData);
          } catch (error) {
            console.error('JSON Parse Error:', error.message);
            reject(new Error(`Invalid response format: ${error.message}`));
          }
        });
      }).on('error', (error) => {
        console.error('HTTPS Request Error:', error);
        reject(error);
      });
    } catch (error) {
      console.error('Error in fetchSMSData:', error);
      reject(error);
    }
  });
}

// Helper function to format SMS data for display
function formatSMSData(smsArray) {
  if (!Array.isArray(smsArray) || smsArray.length === 0) {
    return '📭 No SMS messages found for this number.';
  }
  
  let formattedText = `📱 *SMS Messages Found (${smsArray.length}):*\n\n`;
  
  smsArray.forEach((sms, index) => {
    const date = new Date(sms.issueDate).toLocaleString();
    const message = sms.message || 'No message content';
    const sender = sms.sender || 'Unknown';
    
    formattedText += `📨 *Message ${index + 1}:*\n`;
    formattedText += `📅 Date: ${date}\n`;
    formattedText += `👤 From: ${sender}\n`;
    formattedText += `📝 Message:\n\`\`\`\n${message}\n\`\`\`\n\n`;
    formattedText += `─────────────────\n\n`;
  });
  
  return formattedText;
}

// Middleware to check authorization
async function checkAuthorization(ctx, next) {
  const userId = ctx.from.id;
  
  // Skip authorization check for admin commands
  if (ctx.message && ctx.message.text && ctx.message.text.startsWith('/authorize')) {
    return next();
  }

  try {
    const isAuthorized = await db.isUserAuthorized(userId);
    
    if (isAuthorized || isAdmin(userId)) {
      return next();
    } else {
      await ctx.reply('❌ You are not authorized to use this bot. Please contact an administrator.');
      return;
    }
  } catch (error) {
    console.error('Error checking authorization:', error);
    await ctx.reply('❌ An error occurred while checking authorization.');
    return;
  }
}

// Start command - available to everyone initially to show authorization status
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const username = ctx.from.username || 'N/A';
  const firstName = ctx.from.first_name || '';
  const lastName = ctx.from.last_name || '';
  
  try {
    const isAuthorized = await db.isUserAuthorized(userId);
    const userIsAdmin = isAdmin(userId);
    
    if (isAuthorized || userIsAdmin) {
      const roleText = userIsAdmin ? '👑 Admin' : '✅ Authorized User';
      await ctx.reply(
        `🤖 Welcome to the Telegram Bot!\n\n` +
        `👤 User: ${firstName} ${lastName} (@${username})\n` +
        `🆔 ID: ${userId}\n` +
        `🔐 Status: ${roleText}\n\n` +
        `Available commands:\n` +
        `• /help - Show help\n` +
        `• /status - Check your status\n` +
        (userIsAdmin ? `• /authorize <user_id> - Authorize a user\n• /revoke <user_id> - Revoke authorization\n• /list - List authorized users\n• /settoken <token> - Set SMS API token\n` : '') +
        `• /info - Get bot information`
      );
    } else {
      await ctx.reply(
        `🤖 Welcome to the Telegram Bot!\n\n` +
        `❌ You are not authorized to use this bot.\n\n` +
        `Please contact an administrator to get access.`
      );
    }
  } catch (error) {
    console.error('Error in start command:', error);
    await ctx.reply('❌ An error occurred. Please try again later.');
  }
});

// Help command - only for authorized users
bot.command('help', checkAuthorization, async (ctx) => {
  const userIsAdmin = isAdmin(ctx.from.id);
  
  let helpText = `🤖 *Bot Help*\n\n` +
    `*Available Commands:*\n` +
    `• /start - Welcome message\n` +
    `• /help - Show this help\n` +
    `• /status - Check your authorization status\n` +
    `• /info - Get bot information\n`;
  
  if (userIsAdmin) {
    helpText += `\n*Admin Commands:*\n` +
      `• /authorize <user_id> - Authorize a user\n` +
      `• /revoke <user_id> - Revoke user authorization\n` +
      `• /list - List all authorized users\n` +
      `• /settoken <token> - Set SMS API authentication token\n`;
  }
  
  await ctx.reply(helpText, { parse_mode: 'Markdown' });
});

// Status command - only for authorized users
bot.command('status', checkAuthorization, async (ctx) => {
  const userId = ctx.from.id;
  const userIsAdmin = isAdmin(userId);
  
  try {
    const isAuthorized = await db.isUserAuthorized(userId);
    const roleText = userIsAdmin ? '👑 Admin' : '✅ Authorized User';
    
    await ctx.reply(
      `📊 *Your Status*\n\n` +
      `👤 Name: ${ctx.from.first_name} ${ctx.from.last_name || ''}\n` +
      `🆔 ID: ${userId}\n` +
      `🔐 Role: ${roleText}\n` +
      `✅ Authorized: Yes`,
      { parse_mode: 'Markdown' }
    );
  } catch (error) {
    console.error('Error in status command:', error);
    await ctx.reply('❌ Error checking status.');
  }
});

// Info command - only for authorized users
bot.command('info', checkAuthorization, async (ctx) => {
  await ctx.reply(
    `ℹ️ *Bot Information*\n\n` +
    `🤖 This is a secured Telegram bot with user authorization.\n\n` +
    `🔐 Only authorized users can use this bot.\n` +
    `👑 Admins can authorize new users using /authorize command.\n\n` +
    `📝 Built with Node.js, Telegraf, and SQLite.`,
    { parse_mode: 'Markdown' }
  );
});

// Set token command - only for admins
bot.command('settoken', async (ctx) => {
  const adminId = ctx.from.id;
  
  if (!isAdmin(adminId)) {
    await ctx.reply('❌ You are not authorized to use this command. Admin access required.');
    return;
  }
  
  const args = ctx.message.text.split(' ');
  if (args.length < 2) {
    await ctx.reply(
      '❌ Usage: /settoken <token>\n\n' +
      'Example: /settoken 80304a5bf66696532e75a22495e1a871280fd91fe0d8f87a6e1957f9183a7fb5\n\n' +
      '💡 Get your token from the email authentication link.'
    );
    return;
  }
  
  const token = args[1];
  SMS_API_TOKEN = token;
  
  try {
    // Test the token by trying to authenticate
    const cookies = await authenticateAndGetCookies(token);
    
    // Store the cookies in database for future use
    await db.storeCookies(cookies, token);
    console.log('Stored authentication cookies in database');
    
    // Additional validation: make a test API call to verify authentication works
    const testPhoneNumber = '1234567890'; // dummy number for testing
    try {
      const testUrl = `https://beta.full-sms.com/api/edr?number=${testPhoneNumber}`;
      const testOptions = {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept': 'application/json, text/plain, */*',
          'Cookie': cookies.join('; ')
        }
      };
      
      const testResponse = await new Promise((resolve, reject) => {
        https.get(testUrl, testOptions, (res) => {
          let data = '';
          res.on('data', (chunk) => { data += chunk; });
          res.on('end', () => {
            resolve({ statusCode: res.statusCode, data });
          });
        }).on('error', reject);
      });
      
      console.log('Test API call status:', testResponse.statusCode);
      console.log('Test API response (first 200 chars):', testResponse.data.substring(0, 200));
      
      // More strict validation - check for authentication failures
      if (testResponse.statusCode === 401) {
        throw new Error('Token expired - API returned 401 Unauthorized');
      }
      
      if (testResponse.statusCode === 403) {
        throw new Error('Token invalid - API returned 403 Forbidden');
      }
      
      // Check if response indicates authentication failure
      if (testResponse.data.includes('login') || testResponse.data.includes('signin') || testResponse.data.includes('auth') || testResponse.data.includes('unauthorized')) {
        throw new Error('Token validation failed - API returned authentication page');
      }
      
      // Check if response is HTML (indicates redirect to login)
      if (testResponse.data.trim().startsWith('<') && testResponse.data.includes('<html')) {
        throw new Error('Token validation failed - API returned HTML login page');
      }
      
      // Check for specific error responses
      if (testResponse.data.includes('error') && testResponse.data.includes('expired')) {
        throw new Error('Token has expired');
      }
      
      // For a successful test, we should get either JSON or a specific response format
      // If status is 200 and we get JSON, that's good
      if (testResponse.statusCode === 200) {
        try {
          JSON.parse(testResponse.data);
          console.log('✅ Token validation successful - received valid JSON response');
        } catch (jsonError) {
          // Even if it's not JSON, if we got 200 without auth redirects, it's probably OK
          console.log('✅ Token validation successful - received 200 response');
        }
      } else if (testResponse.statusCode === 302) {
        // 302 might be OK if it's not redirecting to auth
        console.log('⚠️ Token validation - received 302 redirect, but no auth content detected');
      } else {
        throw new Error(`Unexpected API response status: ${testResponse.statusCode}`);
      }
      
    } catch (validationError) {
      // Clear the stored cookies since validation failed
      await db.clearExpiredCookies();
      throw new Error(`Token validation failed: ${validationError.message}`);
    }
    
    await ctx.reply('✅ Token set successfully, authentication test passed, and cookies stored for future use!');
    console.log(`Admin ${adminId} updated SMS API token`);
  } catch (error) {
    await ctx.reply(`⚠️ Token set but authentication test failed: ${error.message}`);
    console.log(`Admin ${adminId} set SMS API token but authentication failed:`, error.message);
  }
});

// Authorize command - only for admins
bot.command('authorize', async (ctx) => {
  const adminId = ctx.from.id;
  
  if (!isAdmin(adminId)) {
    await ctx.reply('❌ You are not authorized to use this command. Admin access required.');
    return;
  }
  
  const args = ctx.message.text.split(' ');
  if (args.length < 2) {
    await ctx.reply('❌ Usage: /authorize <user_id>\n\nExample: /authorize 123456789');
    return;
  }
  
  const targetUserId = parseInt(args[1]);
  if (isNaN(targetUserId)) {
    await ctx.reply('❌ Invalid user ID. Please provide a valid numeric user ID.');
    return;
  }
  
  try {
    // Check if user is already authorized
    const isAlreadyAuthorized = await db.isUserAuthorized(targetUserId);
    if (isAlreadyAuthorized) {
      await ctx.reply(`ℹ️ User ${targetUserId} is already authorized.`);
      return;
    }
    
    // Authorize the user
    await db.authorizeUser(targetUserId, 'Unknown', 'Unknown', '', adminId);
    await ctx.reply(`✅ User ${targetUserId} has been authorized successfully!`);
    
    // Send notification to the authorized user
    try {
      await bot.telegram.sendMessage(
        targetUserId,
        `🎉 *Congratulations!*\n\n` +
        `✅ You have been authorized to use this bot!\n\n` +
        `You can now use all available commands. Send /help to get started.\n\n` +
        `Welcome aboard! 🤖`,
        { parse_mode: 'Markdown' }
      );
      await ctx.reply(`📬 Notification sent to user ${targetUserId}.`);
    } catch (notificationError) {
      console.error('Error sending notification to user:', notificationError);
      await ctx.reply(`⚠️ User authorized but couldn't send notification (user may need to start the bot first).`);
    }
    
    console.log(`Admin ${adminId} authorized user ${targetUserId}`);
    
  } catch (error) {
    console.error('Error authorizing user:', error);
    await ctx.reply('❌ Error authorizing user. Please try again.');
  }
});

// Revoke command - only for admins
bot.command('revoke', async (ctx) => {
  const adminId = ctx.from.id;
  
  if (!isAdmin(adminId)) {
    await ctx.reply('❌ You are not authorized to use this command. Admin access required.');
    return;
  }
  
  const args = ctx.message.text.split(' ');
  if (args.length < 2) {
    await ctx.reply('❌ Usage: /revoke <user_id>\n\nExample: /revoke 123456789');
    return;
  }
  
  const targetUserId = parseInt(args[1]);
  if (isNaN(targetUserId)) {
    await ctx.reply('❌ Invalid user ID. Please provide a valid numeric user ID.');
    return;
  }
  
  try {
    const success = await db.removeAuthorization(targetUserId);
    if (success) {
      await ctx.reply(`✅ Authorization revoked for user ${targetUserId}.`);
      
      // Send notification to the user about revocation
      try {
        await bot.telegram.sendMessage(
          targetUserId,
          `🚫 *Access Revoked*\n\n` +
          `Your authorization to use this bot has been revoked by an administrator.\n\n` +
          `If you believe this is a mistake, please contact an administrator.`,
          { parse_mode: 'Markdown' }
        );
        await ctx.reply(`📬 Revocation notification sent to user ${targetUserId}.`);
      } catch (notificationError) {
        console.error('Error sending revocation notification to user:', notificationError);
        await ctx.reply(`⚠️ Authorization revoked but couldn't send notification to user.`);
      }
      
      console.log(`Admin ${adminId} revoked authorization for user ${targetUserId}`);
    } else {
      await ctx.reply(`ℹ️ User ${targetUserId} was not found in authorized users.`);
    }
  } catch (error) {
    console.error('Error revoking authorization:', error);
    await ctx.reply('❌ Error revoking authorization. Please try again.');
  }
});

// List authorized users - only for admins
bot.command('list', async (ctx) => {
  const adminId = ctx.from.id;
  
  if (!isAdmin(adminId)) {
    await ctx.reply('❌ You are not authorized to use this command. Admin access required.');
    return;
  }
  
  try {
    const users = await db.getAuthorizedUsers();
    
    if (users.length === 0) {
      await ctx.reply('📝 No authorized users found.');
      return;
    }
    
    let userList = `📝 *Authorized Users (${users.length}):*\n\n`;
    
    users.forEach((user, index) => {
      const date = new Date(user.authorized_at).toLocaleDateString();
      userList += `${index + 1}. 🆔 ${user.telegram_id}\n`;
      userList += `   👤 ${user.first_name} ${user.last_name || ''}\n`;
      userList += `   📅 Authorized: ${date}\n\n`;
    });
    
    await ctx.reply(userList, { parse_mode: 'Markdown' });
    
  } catch (error) {
    console.error('Error listing users:', error);
    await ctx.reply('❌ Error retrieving user list. Please try again.');
  }
});

// Handle unauthorized messages
bot.on('message', async (ctx, next) => {
  const userId = ctx.from.id;
  
  try {
    const isAuthorized = await db.isUserAuthorized(userId);
    
    if (!isAuthorized && !isAdmin(userId)) {
      await ctx.reply(
        `❌ You are not authorized to use this bot.\n\n` +
        `Please contact an administrator to get access.`
      );
      return;
    }
    
    // If authorized, process the message
    return next();
  } catch (error) {
    console.error('Error in message handler:', error);
    await ctx.reply('❌ An error occurred while processing your message.');
  }
});

// Default message handler for authorized users
bot.on('text', checkAuthorization, async (ctx) => {
  const messageText = ctx.message.text;
  
  // Check if the message contains a phone number without plus prefix
  const phoneNumber = detectPhoneNumber(messageText);
  if (phoneNumber) {
    await ctx.reply(
      `📞 *Phone number detected!*\n\n` +
      `🔍 Searching for SMS messages for: ${phoneNumber}\n\n` +
      `⏳ Please wait...`,
      { parse_mode: 'Markdown' }
    );
    
    try {
      // Fetch SMS data from API
      const smsData = await fetchSMSData(phoneNumber);
      
      // Format and send SMS data
      const formattedSMS = formatSMSData(smsData);
      
      // Split message if it's too long (Telegram limit is ~4096 characters)
      if (formattedSMS.length > 4000) {
        const chunks = formattedSMS.match(/.{1,4000}(?:\s|$)/g) || [formattedSMS];
        for (let i = 0; i < chunks.length; i++) {
          await ctx.reply(chunks[i], { parse_mode: 'Markdown' });
          // Small delay between messages to avoid rate limiting
          if (i < chunks.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
        }
      } else {
        await ctx.reply(formattedSMS, { parse_mode: 'Markdown' });
      }
      
    } catch (error) {
      console.error('Error fetching SMS data:', error);
      
      let errorMessage = `❌ *Error fetching SMS data*\n\n`;
      
      if (error.message.includes('token not configured')) {
        errorMessage += `🔑 *Token Not Configured*\n\n` +
          `The SMS API authentication token is not set.\n\n` +
          `👑 *Admin:* Use the command \`/settoken <your_token>\` to configure authentication.\n\n` +
          `📧 Get your token from the email authentication link.`;
      } else if (error.message.includes('401 Unauthorized') || error.message.includes('401')) {
        errorMessage += `🔑 *Token Expired (401)*\n\n` +
          `The authentication token has expired or is invalid.\n\n` +
          `👑 *Admin:* Please get a new token and use \`/settoken <new_token>\` to update it.\n\n` +
          `📧 Check your email for a new authentication link.\n\n` +
          `⚠️ *Note:* Tokens are single-use and expire after authentication.`;
      } else if (error.message.includes('Token expired') || error.message.includes('403')) {
        errorMessage += `🔑 *Token Expired*\n\n` +
          `The current authentication token has expired.\n\n` +
          `👑 *Admin:* Please get a new token and use \`/settoken <new_token>\` to update it.\n\n` +
          `📧 Check your email for a new authentication link.`;
      } else if (error.message.includes('Authentication failed')) {
        errorMessage += `🔐 *Authentication Failed*\n\n` +
          `Could not authenticate with the SMS API.\n\n` +
          `Possible causes:\n` +
          `• Token is invalid or malformed\n` +
          `• Email configuration is incorrect\n` +
          `• API service is temporarily down\n\n` +
          `👑 *Admin:* Try setting a fresh token with \`/settoken\``;
      } else if (error.message.includes('authentication') || error.message.includes('login')) {
        errorMessage += `🔐 *Authentication Required*\n\n` +
          `The SMS API requires valid authentication.\n\n` +
          `👑 *Admin:* Set up authentication with \`/settoken <token>\``;
      } else {
        errorMessage += `Could not retrieve SMS messages for ${phoneNumber}.\n\n` +
          `Error details: ${error.message}\n\n`;
      }
      
      errorMessage += `\n💡 *Note:* Only admins can configure API tokens.`;
      
      await ctx.reply(errorMessage, { parse_mode: 'Markdown' });
    }
  } else {
    await ctx.reply(
      `👋 Hello! I received your message: "${messageText}"\n\n` +
      `Use /help to see available commands.`
    );
  }
});

// Error handling
bot.catch((err, ctx) => {
  console.error('Bot error:', err);
  if (ctx) {
    ctx.reply('❌ An unexpected error occurred. Please try again later.');
  }
});

// Graceful shutdown
process.once('SIGINT', () => {
  console.log('Received SIGINT. Shutting down gracefully...');
  db.close().then(() => {
    bot.stop('SIGINT');
    process.exit(0);
  });
});

process.once('SIGTERM', () => {
  console.log('Received SIGTERM. Shutting down gracefully...');
  db.close().then(() => {
    bot.stop('SIGTERM');
    process.exit(0);
  });
});

// Start the bot
console.log('Starting Telegram bot...');
console.log('Admin IDs:', ADMIN_IDS);
bot.launch()
  .then(() => {
    console.log('✅ Bot started successfully!');
  })
  .catch((error) => {
    console.error('❌ Failed to start bot:', error);
    process.exit(1);
  });

module.exports = bot;