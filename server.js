const express = require('express');
const admin = require('firebase-admin');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json());

// Firebase Service Account Credentials from Environment Variable
const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: process.env.FIREBASE_DATABASE_URL
});

const db = admin.database();

// Root route to check server status
app.get('/', (req, res) => {
    res.send("Lava Engine API Backend is Running!");
});

// API Endpoint to generate key via Reseller API Key
app.post('/api/generate-key', async (req, res) => {
    const { apiKey, durationId, labelName } = req.body;

    if (!apiKey || !durationId) {
        return res.status(400).json({ status: "error", message: "apiKey and durationId are required." });
    }

    try {
        // 1. Verify Reseller API Key
        const resellersRef = db.ref('resellers');
        const snapshot = await resellersRef.once('value');

        let resellerKey = null;
        let resellerData = null;

        snapshot.forEach(child => {
            if (child.val().api_key === apiKey) {
                resellerKey = child.key;
                resellerData = child.val();
            }
        });

        if (!resellerData) {
            return res.status(401).json({ status: "error", message: "Invalid Reseller API Key." });
        }

        // Check if suspended
        if (resellerData.suspended_until && new Date() < new Date(resellerData.suspended_until)) {
            return res.status(403).json({ status: "error", message: "Reseller Account is Suspended." });
        }

        // 2. Fetch Duration Info & Price
        const durationRef = db.ref('durations/' + durationId);
        const durationSnap = await durationRef.once('value');

        if (!durationSnap.exists()) {
            return res.status(404).json({ status: "error", message: "Duration ID not found." });
        }

        const durationData = durationSnap.val();
        const price = durationData.price || 0;
        const currentBalance = resellerData.balance || 0;

        // 3. Check Balance
        if (currentBalance < price) {
            return res.status(400).json({ status: "error", message: "Insufficient balance." });
        }

        // 4. Generate License Key Format (XXXX-XXXX-XXXX)
        const b1 = Math.random().toString(36).substring(2, 6).toUpperCase();
        const b2 = Math.random().toString(36).substring(2, 6).toUpperCase();
        const b3 = Math.random().toString(36).substring(2, 6).toUpperCase();
        const generatedKey = `${b1}-${b2}-${b3}`;

        const now = new Date();
        const expireDate = new Date(now.getTime() + (durationData.total_hours * 60 * 60 * 1000));
        const customLabel = labelName || "API Auto";

        // 5. Deduct Balance
        const newBalance = currentBalance - price;
        await db.ref(`resellers/${resellerKey}/balance`).set(newBalance);

        // 6. Save Key to Database
        await db.ref('keys/' + generatedKey).set({
            key: generatedKey,
            label_name: customLabel,
            duration_name: durationData.name,
            total_hours: durationData.total_hours,
            device_limit: 1,
            created_by: resellerData.username,
            reseller_id: resellerData.reseller_id,
            created_at: now.toISOString(),
            expire_at: expireDate.toISOString(),
            status: "ACTIVE"
        });

        // 7. Success Response
        return res.json({
            status: "success",
            key: generatedKey,
            duration: durationData.name,
            label: customLabel,
            expire_at: expireDate.toLocaleString(),
            remaining_balance: newBalance
        });

    } catch (error) {
        console.error(error);
        return res.status(500).json({ status: "error", message: "Internal server error." });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API Server running on port ${PORT}`));