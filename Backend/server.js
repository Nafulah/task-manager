// Main Server - Entry Point
const express = require('express')
const mongoose = require('mongoose')
const cors = require('cors')
const path = require('path')
require('dotenv').config()

const app = express()

// Middleware - Allow Frontend to talk to Backend
app.use(cors())
app.use(express.json()) // Parse JSON body

// Connect to MongoDB
mongoose.connect(process.env.MONGO_URI)
  .then(()=> {
    console.log("MongoDB Connected")
    const integrations = require('./services/integrations')
    integrations.sendDueReminders().catch(error => console.error('Reminder worker failed:', error.message))
    setInterval(() => integrations.sendDueReminders().catch(error => console.error('Reminder worker failed:', error.message)), 60 * 60 * 1000)
  })
  .catch(err=> console.log(err))

// Routes
app.use('/api/auth', require('./routes/authRoutes')) //  Auth routes
app.use('/api/tasks', require('./routes/taskRoutes')) //  Protected task routes
app.use('/api/integrations', require('./routes/integrationRoutes'))

// Serve frontend in production
app.use(express.static(path.join(__dirname, '../Frontend/dist')));

app.get(/.*/, (req, res) => {
  res.sendFile(path.join(__dirname, '../Frontend/dist/index.html'));
});
// Start server
app.listen(process.env.PORT || 5000, () => console.log(`Server running on port ${process.env.PORT || 5000}`))
