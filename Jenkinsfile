pipeline {
    agent any

    options {
        timestamps()
        disableConcurrentBuilds()
        buildDiscarder(logRotator(numToKeepStr: '15'))
    }

    parameters {
        choice(
            name: 'DEPLOY_ENV',
            choices: ['production', 'staging'],
            description: 'Target deployment environment'
        )
        booleanParam(
            name: 'ROLLBACK_ONLY',
            defaultValue: false,
            description: 'Skip build and roll back production to the previous healthy release'
        )
    }

    environment {
        // Use DOCKER_REGISTRY='local' when Jenkins builds on the same Ubuntu server,
        // or set DOCKER_REGISTRY (e.g. ghcr.io/your-org) in Jenkins Global Properties.
        DOCKER_REGISTRY = "${env.DOCKER_REGISTRY ?: 'local'}"
        PROD_HOST       = "${env.PROD_HOST ?: '127.0.0.1'}"
        PROD_USER       = "${env.PROD_USER ?: 'deploy'}"
        APP_DIR         = '/opt/auth-app'
    }

    stages {
        stage('Manual Rollback') {
            when {
                expression { return params.ROLLBACK_ONLY == true }
            }
            steps {
                withCredentials([
                    sshUserPrivateKey(
                        credentialsId: 'prod-ubuntu-ssh',
                        keyFileVariable: 'SSH_KEY'
                    )
                ]) {
                    sh '''
                        set -euo pipefail
                        ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "${PROD_USER}@${PROD_HOST}" \
                          "bash ${APP_DIR}/deploy/scripts/rollback.sh"
                    '''
                }
            }
        }

        stage('Code Checkout') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            steps {
                checkout scm
                script {
                    env.GIT_SHORT_SHA = sh(
                        script: 'git rev-parse --short HEAD',
                        returnStdout: true
                    ).trim()
                    env.IMAGE_TAG = "${env.BUILD_NUMBER}-${env.GIT_SHORT_SHA}"
                }
                echo "Building release IMAGE_TAG=${env.IMAGE_TAG} for DEPLOY_ENV=${params.DEPLOY_ENV}"
            }
        }

        stage('Install Dependencies') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            parallel {
                stage('Backend Dependencies') {
                    steps {
                        dir('backend') {
                            sh 'npm ci'
                        }
                    }
                }
                stage('Frontend Dependencies') {
                    steps {
                        dir('frontend') {
                            sh 'npm ci'
                        }
                    }
                }
            }
        }

        stage('Unit Tests & Build Verification') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            parallel {
                stage('Backend Unit Tests') {
                    steps {
                        dir('backend') {
                            sh 'npm run test:ci'
                        }
                    }
                    post {
                        always {
                            junit allowEmptyResults: true, testResults: 'backend/junit.xml'
                        }
                    }
                }
                stage('Frontend Tests & Production Build') {
                    steps {
                        dir('frontend') {
                            sh 'npm run test:ci'
                            sh 'npm run build'
                        }
                    }
                    post {
                        always {
                            junit allowEmptyResults: true, testResults: 'frontend/junit.xml'
                        }
                    }
                }
            }
        }

        stage('Docker Image Build & Push') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            steps {
                script {
                    if (env.DOCKER_REGISTRY == 'local') {
                        sh '''
                            set -euo pipefail
                            docker build \
                              --build-arg APP_VERSION="${IMAGE_TAG}" \
                              -t "local/mern-mysql-backend:${IMAGE_TAG}" \
                              -t "local/mern-mysql-backend:latest" \
                              ./backend

                            docker build \
                              --build-arg VITE_API_BASE_URL="" \
                              -t "local/mern-mysql-frontend:${IMAGE_TAG}" \
                              -t "local/mern-mysql-frontend:latest" \
                              ./frontend
                        '''
                    } else {
                        withCredentials([
                            usernamePassword(
                                credentialsId: 'docker-registry-creds',
                                usernameVariable: 'REGISTRY_USER',
                                passwordVariable: 'REGISTRY_PASS'
                            )
                        ]) {
                            sh '''
                                set -euo pipefail
                                echo "$REGISTRY_PASS" | docker login "${DOCKER_REGISTRY%%/*}" -u "$REGISTRY_USER" --password-stdin

                                docker build \
                                  --build-arg APP_VERSION="${IMAGE_TAG}" \
                                  -t "${DOCKER_REGISTRY}/mern-mysql-backend:${IMAGE_TAG}" \
                                  -t "${DOCKER_REGISTRY}/mern-mysql-backend:latest" \
                                  ./backend

                                docker build \
                                  --build-arg VITE_API_BASE_URL="" \
                                  -t "${DOCKER_REGISTRY}/mern-mysql-frontend:${IMAGE_TAG}" \
                                  -t "${DOCKER_REGISTRY}/mern-mysql-frontend:latest" \
                                  ./frontend

                                docker push "${DOCKER_REGISTRY}/mern-mysql-backend:${IMAGE_TAG}"
                                docker push "${DOCKER_REGISTRY}/mern-mysql-backend:latest"
                                docker push "${DOCKER_REGISTRY}/mern-mysql-frontend:${IMAGE_TAG}"
                                docker push "${DOCKER_REGISTRY}/mern-mysql-frontend:latest"
                            '''
                        }
                    }
                }
            }
            post {
                always {
                    sh '''
                        if [ "${DOCKER_REGISTRY}" != "local" ]; then
                          docker logout "${DOCKER_REGISTRY%%/*}" || true
                        fi
                    '''
                }
            }
        }

        stage('Zero-Downtime Deploy to Ubuntu') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            steps {
                script {
                    if (env.DOCKER_REGISTRY == 'local') {
                        withCredentials([
                            sshUserPrivateKey(
                                credentialsId: 'prod-ubuntu-ssh',
                                keyFileVariable: 'SSH_KEY'
                            ),
                            file(
                                credentialsId: "env-${params.DEPLOY_ENV}",
                                variable: 'ENV_SECRET_FILE'
                            )
                        ]) {
                            sh '''
                                set -euo pipefail
                                SSH_OPTS="-i ${SSH_KEY} -o StrictHostKeyChecking=accept-new"

                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" "mkdir -p ${APP_DIR}/deploy/nginx ${APP_DIR}/deploy/scripts ${APP_DIR}/deploy/monitoring ${APP_DIR}/backend/sql ${APP_DIR}/state"
                                scp $SSH_OPTS docker-compose.prod.yml "${PROD_USER}@${PROD_HOST}:${APP_DIR}/docker-compose.prod.yml"
                                scp $SSH_OPTS -r deploy/nginx deploy/scripts deploy/monitoring "${PROD_USER}@${PROD_HOST}:${APP_DIR}/deploy/"
                                scp $SSH_OPTS backend/sql/init.sql "${PROD_USER}@${PROD_HOST}:${APP_DIR}/backend/sql/init.sql"
                                scp $SSH_OPTS "$ENV_SECRET_FILE" "${PROD_USER}@${PROD_HOST}:${APP_DIR}/.env.prod"
                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" "chmod 600 ${APP_DIR}/.env.prod && chmod +x ${APP_DIR}/deploy/scripts/*.sh"
                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" \
                                  "DOCKER_REGISTRY=local IMAGE_TAG=${IMAGE_TAG} bash ${APP_DIR}/deploy/scripts/deploy.sh"
                            '''
                        }
                    } else {
                        withCredentials([
                            sshUserPrivateKey(
                                credentialsId: 'prod-ubuntu-ssh',
                                keyFileVariable: 'SSH_KEY'
                            ),
                            file(
                                credentialsId: "env-${params.DEPLOY_ENV}",
                                variable: 'ENV_SECRET_FILE'
                            ),
                            usernamePassword(
                                credentialsId: 'docker-registry-creds',
                                usernameVariable: 'REGISTRY_USER',
                                passwordVariable: 'REGISTRY_PASS'
                            )
                        ]) {
                            sh '''
                                set -euo pipefail
                                SSH_OPTS="-i ${SSH_KEY} -o StrictHostKeyChecking=accept-new"

                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" "mkdir -p ${APP_DIR}/deploy/nginx ${APP_DIR}/deploy/scripts ${APP_DIR}/deploy/monitoring ${APP_DIR}/backend/sql ${APP_DIR}/state"
                                scp $SSH_OPTS docker-compose.prod.yml "${PROD_USER}@${PROD_HOST}:${APP_DIR}/docker-compose.prod.yml"
                                scp $SSH_OPTS -r deploy/nginx deploy/scripts deploy/monitoring "${PROD_USER}@${PROD_HOST}:${APP_DIR}/deploy/"
                                scp $SSH_OPTS backend/sql/init.sql "${PROD_USER}@${PROD_HOST}:${APP_DIR}/backend/sql/init.sql"
                                scp $SSH_OPTS "$ENV_SECRET_FILE" "${PROD_USER}@${PROD_HOST}:${APP_DIR}/.env.prod"
                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" "chmod 600 ${APP_DIR}/.env.prod && chmod +x ${APP_DIR}/deploy/scripts/*.sh"

                                echo "$REGISTRY_PASS" | ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" \
                                  "docker login ${DOCKER_REGISTRY%%/*} -u ${REGISTRY_USER} --password-stdin"

                                ssh $SSH_OPTS "${PROD_USER}@${PROD_HOST}" \
                                  "DOCKER_REGISTRY=${DOCKER_REGISTRY} IMAGE_TAG=${IMAGE_TAG} bash ${APP_DIR}/deploy/scripts/deploy.sh"
                            '''
                        }
                    }
                }
            }
        }

        stage('External Smoke & Health Verification') {
            when {
                expression { return params.ROLLBACK_ONLY == false }
            }
            steps {
                script {
                    try {
                        sh '''
                            set -euo pipefail
                            echo "Verifying public Nginx endpoint on http://${PROD_HOST}/health ..."
                            curl -fsS --retry 5 --retry-delay 3 "http://${PROD_HOST}/health"
                            curl -fsS -I "http://${PROD_HOST}/" | grep -q "200"
                        '''
                    } catch (err) {
                        echo "External smoke check failed! Triggering automatic rollback on ${PROD_HOST}..."
                        withCredentials([
                            sshUserPrivateKey(
                                credentialsId: 'prod-ubuntu-ssh',
                                keyFileVariable: 'SSH_KEY'
                            )
                        ]) {
                            sh '''
                                ssh -i "$SSH_KEY" -o StrictHostKeyChecking=accept-new "${PROD_USER}@${PROD_HOST}" \
                                  "bash ${APP_DIR}/deploy/scripts/rollback.sh"
                            '''
                        }
                        error("Deployment failed external smoke test and was automatically rolled back.")
                    }
                }
            }
        }
    }

    post {
        success {
            echo "Pipeline succeeded: ${params.ROLLBACK_ONLY ? 'Rollback completed' : "Deployed ${env.IMAGE_TAG} with zero downtime"}."
        }
        failure {
            echo "Pipeline failed. Verify logs above; automatic rollback protects the active slot if cutover failed."
        }
        always {
            cleanWs(deleteDirs: true, notFailBuild: true)
        }
    }
}
