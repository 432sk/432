# specify node.js image
FROM node:26-alpine

# use production node environment by default
ENV NODE_ENV=production

# default database client for the image; compose files may override it
ARG DB_CLIENT=better-sqlite3
ENV DB_CLIENT=${DB_CLIENT}

# set working directory.
WORKDIR /432

# download dependencies while using Docker's caching
RUN --mount=type=bind,source=package.json,target=package.json \
    --mount=type=cache,target=/root/.npm \
    npm install --omit=dev

RUN mkdir -p /var/lib/432

# copy the rest of source files into the image
COPY . .

# expose the port that the app listens on
EXPOSE 3000

# initialize the database, then replace the shell with the application process
CMD ["sh", "-c", "npm run migrate && exec npm start"]
