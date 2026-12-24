FROM node:24-alpine

WORKDIR /app

# Copy app files (zero npm install needed!)
COPY package.json constants.js db.js pdf.js excel.js server.js ./
COPY assets ./assets
COPY public ./public

# Ensure data folder exists for SQLite
RUN mkdir -p /app/data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3456
ENV DATA_DIR=/app/data

EXPOSE 3456

CMD ["node", "server.js"]
