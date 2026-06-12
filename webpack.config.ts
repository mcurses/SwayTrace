const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');

module.exports = (env: any, argv: any) => {
    const isProd = argv?.mode === 'production' || process.env.NODE_ENV === 'production';

    return {
        entry: './src/main.ts',
        mode: isProd ? 'production' : 'development',
        devtool: isProd ? 'source-map' : 'eval-cheap-module-source-map',
        module: {
            rules: [
                {
                    test: /\.tsx?$/,
                    use: 'ts-loader',
                    exclude: /node_modules/,
                },
                {
                    test: /\.m?js$/,
                    use: {
                        loader: "babel-loader",
                        options: {
                            presets: ["@babel/preset-env"],
                            plugins: ["@babel/plugin-transform-object-assign"],
                        },
                    },
                },
                {
                    test: /\.css$/i,
                    use: ['style-loader', 'css-loader'],
                }
            ],
        },
        resolve: {
            extensions: ['.tsx', '.ts', '.js'],
            modules: [
                path.resolve('./src'),
                path.resolve('./node_modules')
            ],
            mainFields: ['module', 'main']
        },
        devServer: {
            static: {
                directory: path.join(__dirname, 'dist'),
            },
            compress: true,
            port: 9000
        },
        plugins: [
            new CopyWebpackPlugin({
                patterns: [
                    { from: 'src/assets', to: 'assets', globOptions: { ignore: ['**/.DS_Store'] } },
                    { from: 'src/index.html', to: 'index.html' },
                ],
            }),
        ],
        output: {
            filename: 'bundle.js',
            // E45.2 — async chunks (the lazily-imported three.js model
            // slicer) get their own named files next to bundle.js.
            chunkFilename: '[name].bundle.js',
            path: path.resolve(__dirname, 'dist'),
        },
    };
};
