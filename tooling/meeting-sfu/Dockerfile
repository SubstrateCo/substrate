FROM golang:1.25.5-alpine3.23 AS build
WORKDIR /relay
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -o /meeting-sfu .

FROM alpine:3.23.2
RUN addgroup -S relay && adduser -S -G relay relay
COPY --from=build /meeting-sfu /usr/local/bin/meeting-sfu
USER relay
EXPOSE 8788/tcp 50000/udp
ENTRYPOINT ["meeting-sfu"]
