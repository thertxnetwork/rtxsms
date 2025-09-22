const sqlite3 = require('sqlite3').verbose();
const path = require('path');

class Database {
  constructor(dbPath = './bot.db') {
    this.dbPath = dbPath;
    this.db = null;
    this.init();
  }

  init() {
    return new Promise((resolve, reject) => {
      this.db = new sqlite3.Database(this.dbPath, (err) => {
        if (err) {
          console.error('Error opening database:', err.message);
          reject(err);
        } else {
          console.log('Connected to SQLite database.');
          this.createTables().then(resolve).catch(reject);
        }
      });
    });
  }

  createTables() {
    return new Promise((resolve, reject) => {
      const userTableSql = `
        CREATE TABLE IF NOT EXISTS authorized_users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          telegram_id INTEGER UNIQUE NOT NULL,
          username TEXT,
          first_name TEXT,
          last_name TEXT,
          authorized_by INTEGER,
          authorized_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `;

      const cookieTableSql = `
        CREATE TABLE IF NOT EXISTS api_cookies (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cookie_data TEXT NOT NULL,
          token_used TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          expires_at DATETIME,
          is_active BOOLEAN DEFAULT 1
        )
      `;

      this.db.run(userTableSql, (err) => {
        if (err) {
          console.error('Error creating authorized_users table:', err.message);
          reject(err);
        } else {
          this.db.run(cookieTableSql, (err) => {
            if (err) {
              console.error('Error creating api_cookies table:', err.message);
              reject(err);
            } else {
              console.log('Database tables created/verified successfully.');
              resolve();
            }
          });
        }
      });
    });
  }

  isUserAuthorized(telegramId) {
    return new Promise((resolve, reject) => {
      const sql = 'SELECT telegram_id FROM authorized_users WHERE telegram_id = ?';
      this.db.get(sql, [telegramId], (err, row) => {
        if (err) {
          reject(err);
        } else {
          resolve(!!row);
        }
      });
    });
  }

  authorizeUser(telegramId, username, firstName, lastName, authorizedBy) {
    return new Promise((resolve, reject) => {
      const sql = `
        INSERT OR REPLACE INTO authorized_users 
        (telegram_id, username, first_name, last_name, authorized_by) 
        VALUES (?, ?, ?, ?, ?)
      `;
      
      this.db.run(sql, [telegramId, username, firstName, lastName, authorizedBy], function(err) {
        if (err) {
          reject(err);
        } else {
          resolve(this.lastID);
        }
      });
    });
  }

  removeAuthorization(telegramId) {
    return new Promise((resolve, reject) => {
      const sql = 'DELETE FROM authorized_users WHERE telegram_id = ?';
      this.db.run(sql, [telegramId], function(err) {
        if (err) {
          reject(err);
        } else {
          resolve(this.changes > 0);
        }
      });
    });
  }

  getAuthorizedUsers() {
    return new Promise((resolve, reject) => {
      const sql = 'SELECT * FROM authorized_users ORDER BY authorized_at DESC';
      this.db.all(sql, [], (err, rows) => {
        if (err) {
          reject(err);
        } else {
          resolve(rows);
        }
      });
    });
  }

  // Cookie management methods
  storeCookies(cookies, tokenUsed) {
    return new Promise((resolve, reject) => {
      // First, deactivate old cookies
      const deactivateSql = 'UPDATE api_cookies SET is_active = 0 WHERE is_active = 1';
      this.db.run(deactivateSql, (err) => {
        if (err) {
          console.error('Error deactivating old cookies:', err);
        }
        
        // Store new cookies
        const cookieData = JSON.stringify(cookies);
        const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours from now
        
        const insertSql = `
          INSERT INTO api_cookies (cookie_data, token_used, expires_at, is_active)
          VALUES (?, ?, ?, 1)
        `;
        
        this.db.run(insertSql, [cookieData, tokenUsed, expiresAt.toISOString()], function(err) {
          if (err) {
            reject(err);
          } else {
            console.log('Cookies stored in database with ID:', this.lastID);
            resolve(this.lastID);
          }
        });
      });
    });
  }

  getActiveCookies() {
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT cookie_data, created_at, expires_at 
        FROM api_cookies 
        WHERE is_active = 1 AND expires_at > datetime('now')
        ORDER BY created_at DESC 
        LIMIT 1
      `;
      
      this.db.get(sql, [], (err, row) => {
        if (err) {
          reject(err);
        } else if (row) {
          try {
            const cookies = JSON.parse(row.cookie_data);
            resolve({
              cookies: cookies,
              createdAt: row.created_at,
              expiresAt: row.expires_at
            });
          } catch (parseError) {
            console.error('Error parsing cookie data:', parseError);
            resolve(null);
          }
        } else {
          resolve(null);
        }
      });
    });
  }

  clearExpiredCookies() {
    return new Promise((resolve, reject) => {
      const sql = "UPDATE api_cookies SET is_active = 0 WHERE expires_at <= datetime('now')";
      this.db.run(sql, function(err) {
        if (err) {
          reject(err);
        } else {
          if (this.changes > 0) {
            console.log(`Cleared ${this.changes} expired cookie entries`);
          }
          resolve(this.changes);
        }
      });
    });
  }

  close() {
    return new Promise((resolve) => {
      if (this.db) {
        this.db.close((err) => {
          if (err) {
            console.error('Error closing database:', err.message);
          } else {
            console.log('Database connection closed.');
          }
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}

module.exports = Database;