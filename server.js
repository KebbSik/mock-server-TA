const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { registerTourRoutes } = require('./tours-api');
const { registerBookingRoutes } = require('./bookings-api');

const app = express();
const PORT = process.env.PORT || 8080;
const API_PREFIX = '/api/v1';
const DB_PATH = path.join(__dirname, 'users.json');

// Enable Cross-Origin Resource Sharing (CORS) so your Angular app on port 4200 can communicate with it
app.use(cors());
app.use(express.json());

// --------------------------------------------------------------------------
// 0. LOCAL JSON PERSISTENCE INITIALIZATION & HELPERS
// --------------------------------------------------------------------------
const SEED_USERS = {
  'customer@travel.com': {
    password: 'Password123',
    firstName: 'John',
    lastName: 'Doe',
    role: 'CUSTOMER',
  },
  'customer2@travel.com': {
    password: 'Password123',
    firstName: 'Jane',
    lastName: 'Smith',
    role: 'CUSTOMER',
  },
  'agent@travel.com': {
    password: 'Password123',
    firstName: 'Sarah',
    lastName: 'Jenkins',
    role: 'TRAVEL_AGENT',
  },
  'agent2@travel.com': {
    password: 'Password123',
    firstName: 'Marco',
    lastName: 'Rossi',
    role: 'TRAVEL_AGENT',
  },
  'admin@travel.com': {
    password: 'Password123',
    firstName: 'Alex',
    lastName: 'Smith',
    role: 'ADMIN',
  },
};

function getUserNames(user) {
  if (user.firstName && user.lastName) {
    return { firstName: user.firstName, lastName: user.lastName };
  }

  const parts = (user.name || '').trim().split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ') || '',
  };
}

/**
 * Safely reads current users from the local json file database.
 * Seeds the file with initial configurations if it doesn't exist yet.
 */
function readUsersFromDB() {
  try {
    if (!fs.existsSync(DB_PATH)) {
      fs.writeFileSync(DB_PATH, JSON.stringify(SEED_USERS, null, 2), 'utf8');
      return SEED_USERS;
    }
    const fileContent = fs.readFileSync(DB_PATH, 'utf8');
    return JSON.parse(fileContent);
  } catch (error) {
    console.error('❌ Failed reading or parsing users.json DB file:', error.message);
    return SEED_USERS;
  }
}

/**
 * Persists user object updates back to disk.
 */
function writeUsersToDB(usersData) {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(usersData, null, 2), 'utf8');
  } catch (error) {
    console.error('❌ Failed writing updates to users.json DB file:', error.message);
  }
}

// --------------------------------------------------------------------------
// 1. SERVE SWAGGER DOCUMENTATION HTML
// --------------------------------------------------------------------------
app.get('/docs', (req, res) => {
  const htmlPath = path.join(__dirname, 'openapi_travel_agency_sprint1_v1.html');
  
  fs.readFile(htmlPath, 'utf8', (err, data) => {
    if (err) {
      res.status(500).send('Error loading openapi_travel_agency_sprint1_v1.html file.');
      return;
    }
    res.send(data);
  });
});

// --------------------------------------------------------------------------
// 2. MOCK API ENDPOINTS
// --------------------------------------------------------------------------

/**
 * Sign-Up Mock Action
 * Persists new entries to local users.json DB
 */
app.post(`${API_PREFIX}/auth/sign-up`, (req, res) => {
  const { email, firstName, lastName, password } = req.body;
  
  if (!email || !firstName || !lastName || !password) {
    return res.status(400).json({ message: 'Missing required registration fields.' });
  }

  const currentUsers = readUsersFromDB();
  const normalizedEmail = email.toLowerCase().trim();

  // Guard against duplicate accounts
  if (currentUsers[normalizedEmail]) {
    return res.status(400).json({ message: 'User account with this email already exists.' });
  }

  currentUsers[normalizedEmail] = {
    password: password,
    firstName: firstName.trim(),
    lastName: lastName.trim(),
    role: 'CUSTOMER',
  };

  writeUsersToDB(currentUsers);

  res.status(201).json({
    message: 'User registered successfully!',
  });
});

/**
 * Sign-In Mock Action
 * Validates entries using local users.json DB metadata
 */
app.post(`${API_PREFIX}/auth/sign-in`, (req, res) => {
  const { email, password } = req.body;
  
  if (!email || !password) {
    return res.status(400).json({ message: 'Email and password are required.' });
  }

  const currentUsers = readUsersFromDB();
  const normalizedEmail = email.toLowerCase().trim();
  const user = currentUsers[normalizedEmail];

  // Emulates bad credentials check
  if (!user || user.password !== password) {
    return res.status(401).json({ 
      message: 'Invalid email or password. Please check your credentials.' 
    });
  }

  const token = `mock-jwt-token-${Date.now()}`;
  user.activeToken = token;
  currentUsers[normalizedEmail] = user;
  writeUsersToDB(currentUsers);

  const { firstName, lastName } = getUserNames(user);

  res.json({
    idToken: token,
    role: user.role,
    firstName,
    lastName,
    email: normalizedEmail,
  });
});

/**
 * Get Users List Endpoint
 * Dynamically reads the database file and converts it into an iterable array for Angular templates
 */
app.get(`${API_PREFIX}/users`, (req, res) => {
  const currentUsers = readUsersFromDB();
  
  // Transform key-value object matrix into a clean array
  const usersList = Object.keys(currentUsers).map((email) => {
    const user = currentUsers[email];
    const { firstName, lastName } = getUserNames(user);
    return {
      email,
      firstName,
      lastName,
      role: user.role,
    };
  });

  res.json(usersList);
});

// --------------------------------------------------------------------------
// 3. TOUR API ENDPOINTS (mirrors backend contract — auth untouched)
// --------------------------------------------------------------------------
registerTourRoutes(app, API_PREFIX);
registerBookingRoutes(app, API_PREFIX);

// --------------------------------------------------------------------------
// 4. SERVER STARTUP
// --------------------------------------------------------------------------

app.listen(PORT, '0.0.0.0', (error) => {
  if (error) {
    console.error('Failed to start mock server:', error);
    process.exit(1);
  }

  // Ensure database file initialization check is triggered on launch
  readUsersFromDB();

  console.log(`\n🚀 Persistent Mock Server cleanly deployed at http://localhost:${PORT}`);
  console.log(`📑 View interactive Swagger UI docs at: http://localhost:${PORT}/docs`);
  console.log(`💾 JSON database synchronized at: ${DB_PATH}`);
  console.log(`\n👉 Tour API endpoints (same paths as backend):`);
  console.log(`   - GET ${API_PREFIX}/tours/available`);
  console.log(`   - GET ${API_PREFIX}/tours/destinations?destination=...`);
  console.log(`   - GET ${API_PREFIX}/tours/{id}`);
  console.log(`   - GET ${API_PREFIX}/tours/{id}/reviews`);
  console.log(`   - POST ${API_PREFIX}/tours/{id}/reviews`);
  console.log(`   - PUT ${API_PREFIX}/tours/{id}/reviews/{reviewId}`);
  console.log(`   - GET ${API_PREFIX}/bookings`);
  console.log(`   - POST ${API_PREFIX}/bookings`);
  console.log(`   - POST ${API_PREFIX}/bookings/{id}/cancel`);
  console.log(`   - POST ${API_PREFIX}/bookings/{id}/confirm`);
  console.log(`   - POST ${API_PREFIX}/bookings/{id}/edit`);
  console.log(`\n👉 Available Sandbox Accounts (Password: Password123):`);
  console.log(`   - Customer 1:   customer@travel.com`);
  console.log(`   - Customer 2:   customer2@travel.com`);
  console.log(`   - Travel Agent: agent@travel.com`);
  console.log(`   - Travel Agent: agent2@travel.com`);
  console.log(`   - Admin:        admin@travel.com\n`);
});
