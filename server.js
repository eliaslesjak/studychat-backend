const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const { createServer } = require('http');
const { Server } = require('socket.io');
const { db, initDatabase, bcrypt } = require('./database');
const JWT_SECRET = process.env.JWT_SECRET || 'studychat-secret';
const PORT = process.env.PORT || 3001;
initDatabase();
const registerUser = db.prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)');
const findUserByUsername = db.prepare('SELECT * FROM users WHERE username = ?');
const findUserByEmail = db.prepare('SELECT * FROM users WHERE email = ?');
const getUserById = db.prepare('SELECT id, username, email, total_points FROM users WHERE id = ?');
const updateUserPoints = db.prepare('UPDATE users SET total_points = total_points + ? WHERE id = ?');
const insertActivity = db.prepare('INSERT INTO activities (user_id, subject, minutes, points) VALUES (?, ?, ?, ?)');
const getLeaderboard = db.prepare('SELECT id, username, total_points FROM users ORDER BY total_points DESC LIMIT 50');
const insertMessage = db.prepare('INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)');
const getAllUsers = db.prepare('SELECT id, username, total_points FROM users ORDER BY username');
function authenticateToken(req, res, next) {
  const token = req.cookies.token;
  if (!token) return res.status(401).json({ error: 'Auth required' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid token' });
    req.user = user;
    next();
  });
}
const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());
app.use(cookieParser());
app.post('/api/auth/register', (req, res) => {
  try {
    const { username, email, password } = req.body;
    if (!username || !email || !password) return res.status(400).json({ error: 'All fields required' });
    if (findUserByUsername(username)) return res.status(400).json({ error: 'Username exists' });
    if (findUserByEmail(email)) return res.status(400).json({ error: 'Email exists' });
    const result = registerUser(username, email, bcrypt.hashSync(password, 10));
    const user = getUserById(result.lastInsertRowid);
    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json({ user, token });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.post('/api/auth/login', (req, res) => {
  try {
    const { username, password } = req.body;
    const user = findUserByUsername(username);
    if (!user) return res.status(400).json({ error: 'Invalid credentials' });
    if (!bcrypt.compareSync(password, user.password_hash)) return res.status(400).json({ error: 'Invalid credentials' });
    const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('token', token, { httpOnly: true, maxAge: 7 * 24 * 60 * 60 * 1000 });
    res.json({ user: getUserById(user.id), token });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.post('/api/auth/logout', (req, res) => { res.clearCookie('token'); res.json({ message: 'Logged out' }); });
app.get('/api/auth/me', authenticateToken, (req, res) => {
  const user = getUserById(req.user.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json({ user });
});
app.get('/api/users', authenticateToken, (req, res) => { res.json(getAllUsers.all()); });
app.get('/api/users/:id', authenticateToken, (req, res) => {
  const user = getUserById(parseInt(req.params.id));
  if (!user) return res.status(404).json({ error: 'Not found' });
  res.json(user);
});
app.post('/api/activities', authenticateToken, (req, res) => {
  try {
    const { subject, minutes } = req.body;
    if (!subject || !minutes) return res.status(400).json({ error: 'Subject and minutes required' });
    const points = Math.floor(parseInt(minutes));
    const userId = req.user.id;
    db.prepare('INSERT INTO activities (user_id, subject, minutes, points) VALUES (?, ?, ?, ?)').run(userId, subject, minutes, points);
    updateUserPoints.run(points, userId);
    const user = getUserById(userId);
    io.emit('activity_logged', { userId, username: user.username, subject, minutes, points, totalPoints: user.total_points + points, created_at: new Date().toISOString() });
    res.json({ success: true, points, totalPoints: user.total_points + points });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.get('/api/activities', authenticateToken, (req, res) => {
  res.json(db.prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY created_at DESC LIMIT 20').all(req.user.id));
});
app.get('/api/leaderboard', authenticateToken, (req, res) => {
  res.json(getLeaderboard.all());
});
app.get('/api/messages/:userId', authenticateToken, (req, res) => {
  const otherUserId = parseInt(req.params.userId);
  const getMsgs = db.prepare(`SELECT m.*, s.username as sender_name FROM messages m JOIN users s ON m.sender_id = s.id WHERE (m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?) ORDER BY m.created_at ASC`);
  const messages = getMsgs.all(req.user.id, otherUserId, otherUserId, req.user.id);
  db.prepare('UPDATE messages SET read = 1 WHERE receiver_id = ? AND sender_id = ?').run(req.user.id, otherUserId);
  res.json(messages);
});
app.get('/api/conversations', authenticateToken, (req, res) => {
  const getConvs = db.prepare(`SELECT u.id, u.username, u.total_points, m.content as last_message, m.created_at as last_message_time FROM users u LEFT JOIN messages m ON m.id = (SELECT m2.id FROM messages m2 WHERE (m2.sender_id = ? AND m2.receiver_id = u.id) OR (m2.sender_id = u.id AND m2.receiver_id = ?) ORDER BY m2.created_at DESC LIMIT 1) WHERE u.id != ? ORDER BY m.created_at DESC`);
  res.json(getConvs.all(req.user.id, req.user.id, req.user.id));
});
app.post('/api/bot/generate-notes', authenticateToken, (req, res) => {
  try {
    const { unit_name, unit_code, difficulty_level } = req.body;
    if (!unit_name) return res.status(400).json({ error: 'Unit name is required' });
    const userId = req.user.id;
    const level = difficulty_level || 'intermediate';
    const generatedNotes = generateUnitNotes(unit_name, unit_code, level);
    const insertNote = db.prepare('INSERT INTO notes (user_id, unit_name, unit_code, notes_content, topics_covered, difficulty_level) VALUES (?, ?, ?, ?, ?, ?)');
    const result = insertNote.run(userId, unit_name, unit_code || null, generatedNotes.content, generatedNotes.topics, level);
    db.prepare('UPDATE users SET total_points = total_points + 10 WHERE id = ?').run(userId);
    res.json({ success: true, note_id: result.lastInsertRowid, unit_name, unit_code, notes_content: generatedNotes.content, topics_covered: generatedNotes.topics, difficulty_level: level, points_awarded: 10, message: 'Study notes generated successfully!' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.get('/api/bot/notes', authenticateToken, (req, res) => {
  try {
    const notes = db.prepare('SELECT * FROM notes WHERE user_id = ? ORDER BY generated_at DESC').all(req.user.id);
    res.json({ notes });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
app.get('/api/bot/notes/:id', authenticateToken, (req, res) => {
  try {
    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?').get(parseInt(req.params.id), req.user.id);
    if (!note) return res.status(404).json({ error: 'Note not found' });
    res.json({ note });
  } catch (err) { res.status(500).json({ error: err.message }); }
});
function generateUnitNotes(unitName, unitCode, difficulty) {
  const topics = ['Introduction and Key Concepts', 'Core Theories and Frameworks', 'Practical Applications', 'Case Studies and Examples', 'Assessment Preparation', 'Further Reading and Resources'];
  const content = '\n# ' + unitName + (unitCode ? ' (' + unitCode + ')' : '') + '\n\n## 📚 Study Notes - Difficulty: ' + difficulty.charAt(0).toUpperCase() + difficulty.slice(1) + '\n\n### Overview\nThis unit covers fundamental and advanced concepts in **' + unitName + '**. The notes below are structured to help you master the material for assessments and practical application.\n\n---\n\n### 1. ' + topics[0] + '\nUnderstanding the foundations of ' + unitName + ' is essential for success in this unit. Key areas include:\n- Definition and scope of ' + unitName + '\n- Historical context and evolution\n- Why this unit matters in your degree program\n\n### 2. ' + topics[1] + '\nDive into the theoretical frameworks that underpin ' + unitName + ':\n- Core principles and axioms\n- Key models and their applications\n- Limitations and criticisms\n\n### 3. ' + topics[2] + '\nApply what you\'ve learned through practical scenarios:\n- Real-world examples\n- Problem-solving techniques\n- Common pitfalls and how to avoid them\n\n### 4. ' + topics[3] + '\nStudy detailed case analyses:\n- Case study breakdowns\n- Lessons learned\n- Application to similar problems\n\n### 5. ' + topics[4] + '\nPrepare for assessments with:\n- Key formulas and definitions\n- Practice questions\n- Exam tips and strategies\n\n### 6. ' + topics[5] + '\nExpand your knowledge:\n- Recommended textbooks\n- Online resources\n- Academic papers\n\n---\n\n### 🎯 Quick Summary\n- **Unit:** ' + unitName + '\n- **Code:** ' + (unitCode || 'N/A') + '\n- **Level:** ' + difficulty + '\n- **Topics Covered:** ' + topics.join(', ') + '\n\n*Generated by StudyChat AI Study Bot*\n';
  return { content, topics: topics.join(', ') };
}
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: true, credentials: true } });
const onlineUsers = new Map();
io.use((socket, next) => {
  const token = socket.handshake.auth.token;
  if (!token) return next(new Error('Authentication required'));
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return next(new Error('Invalid token'));
    socket.userId = user.id;
    socket.username = user.username;
    next();
  });
});
io.on('connection', (socket) => {
  onlineUsers.set(socket.id, socket.userId);
  socket.join('user_' + socket.userId);
  socket.join('user_' + socket.username);
  io.emit('user_online', { userId: socket.userId, username: socket.username });
  socket.on('send_message', ({ receiverId, content }) => {
    const messageId = db.prepare('INSERT INTO messages (sender_id, receiver_id, content) VALUES (?, ?, ?)').run(socket.userId, receiverId, content).lastInsertRowid;
    const sender = getUserById(socket.userId);
    const message = { id: messageId, sender_id: socket.userId, receiver_id: receiverId, content, created_at: new Date().toISOString(), sender_name: sender.username, read: 0 };
    io.to('user_' + receiverId).emit('receive_message', message);
    socket.emit('receive_message', message);
  });
  socket.on('typing', ({ receiverId }) => {
    io.to('user_' + receiverId).emit('typing', { userId: socket.userId, username: socket.username });
  });
  socket.on('stop_typing', ({ receiverId }) => {
    io.to('user_' + receiverId).emit('stop_typing', { userId: socket.userId });
  });
  socket.on('disconnect', () => {
    const userId = onlineUsers.get(socket.id);
    onlineUsers.delete(socket.id);
    if (userId) io.emit('user_offline', { userId, username: socket.username });
  });
});
httpServer.listen(PORT, () => {
  console.log('StudyChat backend running on http://localhost:' + PORT);
});