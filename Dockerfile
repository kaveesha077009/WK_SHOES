# Build stage: compile Java 21 sources into out/
FROM eclipse-temurin:21-jdk AS build
WORKDIR /app

COPY src ./src
RUN mkdir -p out && \
    javac --release 21 -encoding UTF-8 -d out src/wkshoes/*.java

# Runtime stage: JRE 21 serving public/ and running wkshoes.Server
FROM eclipse-temurin:21-jre
WORKDIR /app

COPY --from=build /app/out ./out
COPY public ./public
RUN mkdir -p data public/uploads

ENV PORT=8090
EXPOSE 8090

CMD ["java", "-cp", "out", "wkshoes.Server"]
