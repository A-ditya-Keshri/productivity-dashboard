FROM node:18-alpine

WORKDIR /app

# Copy package files and install dependencies
COPY backend/package.json backend/package-lock.json* ./backend/
RUN cd backend && npm install --production

# Copy application code
COPY backend/ ./backend/
COPY frontend/ ./frontend/

# Create data directory for SQLite
RUN mkdir -p /app/backend/data

EXPOSE 3000

# Start the server (auto-seeds on first run)
CMD ["node", "backend/server.js"]
